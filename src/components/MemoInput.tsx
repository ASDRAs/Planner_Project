'use client';

import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { captureMemos, previewCapture, suggestCapture, type CaptureDraft } from '@/lib/memo/capture';
import { isLLMClassifierConfigured } from '@/lib/memo/classify/llm';
import { isPlannerDate, KIND_LABELS, PLANNER_KINDS, type PlannerKind } from '@/lib/memo/planner';
import { parseLocalDate } from '@/lib/dateUtils';
import { saveMemoBatch, type Memo, type MemoSaveBatch } from '@/lib/storage';

export interface CaptureSeed {
  inbox?: Memo;
  note?: Memo;
  date?: string;
}

export type CaptureSaveHandler = (destination: 'today' | 'week' | 'inbox' | 'notes', date: string | undefined, batch: MemoSaveBatch) => void;

interface MemoInputProps {
  onSave: CaptureSaveHandler;
  userId?: string;
  seed?: CaptureSeed;
  inline?: boolean;
  existingNoteTags?: string[];
}

const weekday = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' });
const previewDate = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' });
const noTags: string[] = [];

function prepare(raw: string, seed?: CaptureSeed): CaptureDraft {
  const draft = previewCapture(raw);
  if (seed?.note) return { ...draft, kind: 'task', folder: seed.note.folder, tags: seed.note.tags };
  if (seed?.inbox) return {
    ...draft,
    folder: draft.folder ?? seed.inbox.folder,
    tags: [...new Set([...seed.inbox.tags, ...draft.tags])],
  };
  if (seed?.date) return { ...draft, dates: draft.dates.length ? draft.dates : [seed.date] };
  return draft;
}

export default function MemoInput({ onSave, userId, seed, inline = false, existingNoteTags = noTags }: MemoInputProps) {
  const inputId = useId();
  const initialText = seed?.inbox?.content ?? seed?.note?.content.split('\n')[0] ?? '';
  const [raw, setRaw] = useState(initialText);
  const [draft, setDraft] = useState(() => prepare(initialText, seed));
  const [isSuggesting, setIsSuggesting] = useState(() => !!initialText.trim() && isLLMClassifierConfigured());
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const manuallyEdited = useRef(false);
  const saving = useRef(false);

  const requestSuggestion = useEffectEvent((text: string, initial: CaptureDraft, signal: AbortSignal) => (
    suggestCapture(text, initial, {
      existingNoteTags,
      forcedKind: seed?.note ? 'task' : undefined,
      seedDate: seed?.date,
      signal,
    })
  ));

  useEffect(() => {
    if (!raw.trim() || manuallyEdited.current) return;
    const initial = prepare(raw, seed);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (manuallyEdited.current) return;
      const suggestion = await requestSuggestion(raw, initial, controller.signal);
      if (controller.signal.aborted || manuallyEdited.current) return;
      setIsSuggesting(false);
      setDraft({ ...initial, ...suggestion });
    }, 650);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [raw, seed]);

  const changeRaw = (value: string) => {
    manuallyEdited.current = false;
    setRaw(value);
    setDraft(prepare(value, seed));
    setIsSuggesting(!!value.trim() && isLLMClassifierConfigured());
    setError('');
  };

  const editDraft = (changes: Partial<CaptureDraft>) => {
    manuallyEdited.current = true;
    setIsSuggesting(false);
    setDraft((current) => ({ ...current, ...changes }));
  };

  const chooseKind = (kind: PlannerKind) => {
    editDraft({
      kind,
      dateRole: kind === 'note' ? 'record' : kind === 'appointment' || draft.dateRole === 'record' ? 'scheduled' : draft.dateRole,
    });
  };

  const save = async (inbox: boolean) => {
    if (!raw.trim() || saving.current || (!inbox && !canSave)) return;
    const sourceNoteId = seed?.note?.id ?? seed?.inbox?.planner?.sourceNoteId;
    const items: Partial<Memo>[] = inbox ? [{
      content: raw,
      category: 'THOUGHT',
      folder: draft.folder ?? seed?.inbox?.folder,
      tags: seed?.inbox?.tags ?? [],
      planner: { kind: 'inbox', sourceNoteId },
    }] : captureMemos(draft, sourceNoteId);
    if (items.length === 0) return;

    saving.current = true;
    setIsSaving(true);
    setError('');
    try {
      const batch = await saveMemoBatch(items, userId, seed?.inbox?.id);
      const destination = inbox ? 'inbox' : draft.kind === 'note' ? 'notes' : items[0].targetDate ? 'week' : 'today';
      if (inline) changeRaw('');
      onSave(destination, items[0].targetDate, batch);
    } catch {
      setError('저장하지 못했습니다. 입력을 유지했으니 다시 시도해 주세요.');
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  const dates = draft.kind === 'note' ? draft.dates.slice(0, 1) : draft.dates;
  const validDates = [...new Set(dates.filter(isPlannerDate))].sort();
  const dateCount = validDates.length;
  const dateSummary = validDates.slice(0, 3).map((date) => previewDate.format(parseLocalDate(date))).join(' · ');
  const canSave = !isSuggesting && !!draft.kind && !!draft.title.trim() && !!raw.trim()
    && dates.every(isPlannerDate) && (draft.kind !== 'appointment' || dateCount > 0);
  const itemCount = draft.kind === 'note' ? 1 : Math.max(dateCount, 1);

  return (
    <div className={inline ? 'space-y-3' : 'space-y-5'}>
      {seed?.note && <p className="text-sm text-[var(--text-muted)]">원본 노트: {seed.note.content.split('\n')[0]}</p>}
      <div className={inline ? 'planner-capture-field' : 'space-y-2'}>
        {inline ? (
          <h2 className="planner-capture-title"><label htmlFor={inputId}>한 줄로 추가</label></h2>
        ) : (
          <label htmlFor={inputId} className="block text-sm font-medium">한 줄 입력</label>
        )}
        <textarea
          id={inputId}
          autoFocus={!inline}
          rows={inline ? 2 : 3}
          className={'planner-input w-full resize-y' + (inline ? ' planner-capture-input' : '')}
          placeholder={inline ? '예: 내일 오후 2시 수업' : '예: 다음주 월화수 수업'}
          disabled={isSaving}
          value={raw}
          onChange={(event) => changeRaw(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              if (canSave) void save(false);
            }
          }}
        />
      </div>

      {!!raw.trim() && (
        <fieldset disabled={isSaving} className="min-w-0 space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="항목 유형">
            {PLANNER_KINDS.map((kind) => (
              <button type="button" key={kind} className="planner-button" aria-pressed={draft.kind === kind} onClick={() => chooseKind(kind)}>
                {KIND_LABELS[kind]}
              </button>
            ))}
            {isSuggesting && (
              <>
                <span role="status" className="text-xs text-[var(--text-muted)]">AI가 날짜와 유형을 확인 중</span>
                <button type="button" className="planner-button" onClick={() => editDraft({})}>직접 입력</button>
              </>
            )}
            {draft.usedRuleFallback && <span role="status" className="text-xs text-[var(--text-muted)]">AI 응답을 받지 못해 기본 판별 결과를 표시합니다.</span>}
          </div>
          {draft.kind && (
            <>
              <div role="group" aria-label="저장 날짜와 시간" className="planner-capture-summary">
                <p className="text-sm font-semibold">
                  {KIND_LABELS[draft.kind]} {itemCount}건
                  {dateCount > 0 && (
                    <span className="ml-2 font-normal text-[var(--text-muted)]">
                      {dateSummary}{dateCount > 3 ? ` 외 ${dateCount - 3}일` : ''}
                      {draft.kind !== 'note' && draft.time ? ` · ${draft.time}` : ''}
                    </span>
                  )}
                  {dateCount === 0 && draft.kind !== 'note' && (
                    <span className="ml-2 font-normal text-[var(--text-muted)]">
                      {draft.kind === 'appointment' ? '날짜 선택 필요' : '날짜 없음'}
                    </span>
                  )}
                </p>
                {draft.kind === 'task' && (
                  <label className="flex items-center gap-2 text-sm">
                    <span>날짜 용도</span>
                    <select className="planner-input" value={draft.dateRole === 'deadline' ? 'deadline' : 'scheduled'}
                      onChange={(event) => editDraft({ dateRole: event.target.value === 'deadline' ? 'deadline' : 'scheduled' })}>
                      <option value="scheduled">예정일</option>
                      <option value="deadline">마감일</option>
                    </select>
                  </label>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {dates.map((date, index) => (
                    <div key={index} className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2">
                      {isPlannerDate(date) && <span aria-hidden="true" className="text-xs font-semibold text-[var(--accent)]">{weekday.format(parseLocalDate(date))}</span>}
                      <input className="py-2 text-sm" type="date" aria-label={'날짜 ' + (index + 1)} value={date}
                        onChange={(event) => editDraft({ dates: draft.dates.map((current, i) => i === index ? event.target.value : current) })} />
                      <button type="button" className="planner-icon-button" aria-label={'날짜 ' + (index + 1) + ' 제거'}
                        onClick={() => editDraft({ dates: draft.kind === 'note' ? [] : dates.filter((_, i) => i !== index) })}>×</button>
                    </div>
                  ))}
                  {(draft.kind !== 'note' || dates.length === 0) && (
                    <button type="button" className="planner-button" onClick={() => editDraft({ dates: [...dates, ''] })}>날짜 추가</button>
                  )}
                  {draft.kind !== 'note' && dates.some(Boolean) && (
                    <label className="flex items-center gap-2 text-sm">
                      <span>시간</span>
                      <input className="planner-input" type="time" value={draft.time} onChange={(event) => editDraft({ time: event.target.value })} />
                    </label>
                  )}
                </div>
              </div>
              <label className="block space-y-1.5 text-sm">
                <span>저장할 내용</span>
                <textarea className="planner-input w-full resize-y" rows={2} value={draft.title}
                  onChange={(event) => editDraft({ title: event.target.value })} />
              </label>
              {draft.tags.length > 0 && (
                <ul className="flex flex-wrap gap-2 text-xs text-[var(--text-muted)]" aria-label="저장할 태그">
                  {draft.tags.map((tag) => <li className="planner-note-tag" key={tag}>#{tag}</li>)}
                </ul>
              )}
              {draft.kind === 'note' && !!draft.recommendedTags?.length && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                  <span>추천 태그</span>
                  <ul className="flex min-w-0 flex-wrap gap-2" aria-label="추천 태그">
                    {draft.recommendedTags.map((tag) => (
                      <li key={tag} className="min-w-0">
                        <button type="button" className="planner-note-tag planner-memo-text max-w-full text-left"
                          aria-label={'추천 태그 ' + tag + ' 제거'}
                          onClick={() => editDraft({ recommendedTags: draft.recommendedTags?.filter((label) => label !== tag) })}>
                          #{tag} <span aria-hidden="true">×</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </fieldset>
      )}

      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {(!inline || !!raw.trim()) && <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={!raw.trim() || isSaving} className="planner-button" onClick={() => void save(true)}>인박스에 저장</button>
        <button type="button" disabled={!canSave || isSaving} className="planner-button planner-primary" onClick={() => void save(false)}>
          {isSaving ? '저장 중' : draft.kind ? KIND_LABELS[draft.kind] + ' ' + itemCount + '건 저장' : '저장'}
        </button>
      </div>}
    </div>
  );
}
