import { getLocalDateString, getRelativeDateString } from '../dateUtils';
import type { Memo } from '../storage';
import { classifyByRules } from './classify/rules';
import { classifyWithLLM, isLLMClassifierConfigured } from './classify/llm';
import { parseDateExpressions } from './parser/date';
import { parseFolder } from './parser/folder';
import { isPlannerDate, type DateRole, type PlannerKind } from './planner';
import type { Category, Priority } from './types';

export interface CaptureDraft {
  title: string;
  kind: PlannerKind | null;
  dates: string[];
  dateRole: DateRole;
  time: string;
  folder?: string;
  tags: string[];
  recommendedTags?: string[];
  usedRuleFallback?: boolean;
  category: Category;
  priority: Priority;
}

const weekdays = '일월화수목금토';
const action = /하기|해야|만들|보내|준비|제출|예약하|연락|확인하|보고하|결제|구매|작성하|청소|장보기/;
const record = /회의록|기록|메모|노트|아이디어|일지|회고|느낀\s*점|감상|했던|했음/;
const event = /수업|강의|회의|미팅|면접|약속|행사|진료|공연|발표/;
const inlineTag = /(^|[^\S\n])#([\p{L}\p{N}_-]+)(?=$|[\s,.!?])/gmu;

function readCaptureText(raw: string) {
  const { folder, content: originalContent } = parseFolder(raw);
  const tags = new Set<string>();
  const content = originalContent.replace(inlineTag, (_match, prefix: string, tag: string) => {
    tags.add(tag);
    return prefix;
  });
  return { content, folder, tags };
}

export function previewCapture(raw: string, now: Date = new Date()): CaptureDraft {
  const { content, folder, tags } = readCaptureText(raw);
  const deadline = /까지(?=$|[\s,.!?])/.test(content);
  const dateInput = content.replace(/([\d일])까지(?=$|[\s,.!?])/g, '$1');
  const parsed = parseDateExpressions(dateInput, { today: getLocalDateString(now), now });
  const explicit = parsed.matchedPatterns.length > 0;
  const dates = explicit ? parsed.targetDates : [];
  let title = explicit ? parsed.cleanedText : content;

  if (!explicit) {
    title = title.replace(/(^|\s)([일월화수목금토])요일(?:까지|에)?(?=$|[\s,.!?])/g, (_, prefix, day: string) => {
      const offset = (weekdays.indexOf(day) - now.getDay() + 7) % 7;
      dates.push(getRelativeDateString(offset, now));
      return prefix;
    });
  }

  const note = record.test(content) && !action.test(content);
  const rule = classifyByRules(content, false);
  let kind: PlannerKind | null = note ? 'note' : null;
  if (!kind && (action.test(content) || (deadline && dates.length > 0))) kind = 'task';
  if (!kind && event.test(content)) kind = 'appointment';
  if (!kind && rule.category === 'TODO' && dates.length === 0 && rule.confidence >= 0.75) kind = 'task';
  if (!kind && rule.category !== 'TODO' && (rule.confidence >= 0.8 || (dates.length === 0 && tags.size > 0))) kind = 'note';

  let time = '';
  if (kind !== 'note') {
    title = title.replace(/(^|\s)(?:(오전|오후)\s*(1[0-2]|[1-9])\s*시(?:\s*([0-5]?\d)\s*분)?|([01]?\d|2[0-3]):([0-5]\d))(?=$|[\s,.!?])/, (full, prefix, period, hour, minutes, clockHour, clockMinutes) => {
      const hours = period ? (Number(hour) % 12) + (period === '오후' ? 12 : 0) : Number(clockHour);
      time = `${String(hours).padStart(2, '0')}:${String(minutes ?? clockMinutes ?? '0').padStart(2, '0')}`;
      return prefix;
    });
  }

  if (!kind && dates.length > 0 && time) kind = 'appointment';
  if (content.includes('수업')) tags.add('수업');
  if (rule.category === 'GAME_DESIGN') tags.add('게임기획');

  return {
    title: title.replace(/[^\S\n]{2,}/g, ' ').trim() || content.trim(),
    kind,
    dates: [...new Set(dates)],
    dateRole: note ? 'record' : deadline ? 'deadline' : 'scheduled',
    time,
    folder,
    tags: [...tags],
    category: rule.category ?? 'THOUGHT',
    priority: rule.priority,
  };
}

interface CaptureSuggestionOptions {
  existingNoteTags?: string[];
  inheritedTags?: string[];
  forcedKind?: PlannerKind;
  seedDate?: string;
  signal?: AbortSignal;
  now?: Date;
}

export async function suggestCapture(raw: string, draft: CaptureDraft, {
  existingNoteTags = [], inheritedTags = [], forcedKind, seedDate, signal, now = new Date(),
}: CaptureSuggestionOptions = {}): Promise<Partial<CaptureDraft>> {
  const { content, tags } = readCaptureText(raw);
  if (!content.trim()) return {};
  const fallbackKind = draft.kind ?? (draft.dates.length === 0 && !draft.time ? 'note' : null);
  if (!isLLMClassifierConfigured()) return { kind: fallbackKind };
  try {
    const day = new Intl.DateTimeFormat('ko-KR', { weekday: 'long' }).format(now);
    const localTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    const result = await classifyWithLLM(content.trim(), getLocalDateString(now), day, {
      capture: { localTime, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, existingNoteTags, forcedKind },
    }, signal);
    if (!result.capture) return { kind: fallbackKind, usedRuleFallback: true };
    const { dates, time, dateRole } = result.capture;
    const kind = result.plannerKind ?? (dates.length === 0 && !time ? 'note' : null);
    const savedTags = [...new Set([...inheritedTags, ...tags])];
    const tagKeys = new Set(savedTags.map((tag) => tag.trim().toLowerCase()));
    return {
      kind,
      title: kind === 'note' || !kind ? content.trim() : result.cleanContent,
      dates: dates.length > 0 ? dates : seedDate ? [seedDate] : [],
      dateRole: kind === 'note' ? 'record' : kind === 'task' && dateRole === 'deadline' ? 'deadline' : 'scheduled',
      time: kind === 'note' ? '' : time,
      tags: savedTags,
      recommendedTags: kind === 'note' ? result.tags.filter((tag) => !tagKeys.has(tag.toLowerCase())) : [],
      category: result.category,
      priority: result.priority,
    };
  } catch {
    return { kind: fallbackKind, usedRuleFallback: true };
  }
}

export function captureMemos(draft: CaptureDraft, sourceNoteId?: string): Partial<Memo>[] {
  if (!draft.kind || !draft.title.trim()) return [];
  const kind = draft.kind;
  const dates = [...new Set(draft.dates.filter(isPlannerDate))].sort();
  if (kind === 'appointment' && dates.length === 0) return [];
  const targets = (kind === 'note' ? dates.slice(0, 1) : dates);
  const batchId = targets.length > 1 ? crypto.randomUUID() : undefined;
  return (targets.length ? targets : [undefined]).map((date) => ({
    content: draft.title.trim(),
    category: kind === 'note' ? draft.category === 'TODO' ? 'VAULT' : draft.category : 'TODO',
    targetDate: date,
    folder: draft.folder,
    priority: draft.priority,
    tags: kind === 'note' ? [...draft.tags, ...(draft.recommendedTags ?? [])] : draft.tags,
    planner: {
      kind,
      dateRole: date ? kind === 'note' ? 'record' : kind === 'appointment' ? 'scheduled' : draft.dateRole === 'deadline' ? 'deadline' : 'scheduled' : undefined,
      time: date && kind !== 'note' && draft.time ? draft.time : undefined,
      batchId,
      sourceNoteId,
    },
  }));
}
