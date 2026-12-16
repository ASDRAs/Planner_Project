import { getLocalDateString, getRelativeDateString, parseLocalDate } from '../dateUtils';
import type { Memo } from '../storage';

export const PLANNER_KINDS = ['task', 'appointment', 'note'] as const;
export type PlannerKind = typeof PLANNER_KINDS[number];
export type DateRole = 'scheduled' | 'deadline' | 'record';

export interface PlannerFields {
  kind: PlannerKind | 'inbox';
  dateRole?: DateRole;
  time?: string;
  sourceNoteId?: string;
  batchId?: string;
}

export const KIND_LABELS: Record<PlannerKind | 'inbox', string> = {
  task: '할 일', appointment: '일정', note: '노트', inbox: '인박스',
};

const META_PREFIX = '::planner/v1::';
const META_ESCAPE = '::planner/tag::';

export function isPlannerKind(value: unknown): value is PlannerKind {
  return PLANNER_KINDS.some((kind) => kind === value);
}

export function isPlannerTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function normalizePlannerFields(value: unknown): PlannerFields | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { kind, dateRole, time, sourceNoteId, batchId } = value as Record<string, unknown>;
  if (kind !== 'inbox' && !isPlannerKind(kind)) return;
  return {
    kind,
    dateRole: dateRole === 'scheduled' || dateRole === 'deadline' || dateRole === 'record' ? dateRole : undefined,
    time: isPlannerTime(time) ? time : undefined,
    sourceNoteId: typeof sourceNoteId === 'string' && sourceNoteId ? sourceNoteId : undefined,
    batchId: typeof batchId === 'string' && batchId ? batchId : undefined,
  };
}

export function decodePlannerTags(tags: string[]): { tags: string[]; planner?: PlannerFields } {
  for (let index = tags.length - 1; index >= 0; index -= 1) {
    const tag = tags[index];
    if (typeof tag !== 'string' || !tag.startsWith(META_PREFIX)) continue;
    try {
      const payload: unknown = JSON.parse(tag.slice(META_PREFIX.length));
      const planner = normalizePlannerFields(payload);
      if (payload !== null && !planner) continue;
      return {
        planner,
        tags: tags.filter((_, tagIndex) => tagIndex !== index)
          .map((value) => typeof value === 'string' && value.startsWith(META_ESCAPE) ? value.slice(META_ESCAPE.length) : value),
      };
    } catch {
      // Unrecognized tags are ordinary user data.
    }
  }
  return { tags };
}

export function encodePlannerTags(tags: string[], planner?: PlannerFields): string[] {
  if (!planner && !tags.some((tag) => typeof tag === 'string' && tag.startsWith('::planner/'))) return tags;
  return [
    ...tags.map((tag) => typeof tag === 'string' && tag.startsWith('::planner/') ? META_ESCAPE + tag : tag),
    META_PREFIX + JSON.stringify(planner ?? null),
  ];
}

export function memoKind(memo: Memo): PlannerFields['kind'] {
  if (memo.planner) {
    // Older clients can still change the task/archive category column.
    if (memo.planner.kind === 'inbox') return memo.planner.kind;
    if (memo.category === 'TODO') return memo.planner.kind === 'appointment' ? 'appointment' : 'task';
    return 'note';
  }
  return memo.category === 'TODO' ? 'task' : 'note';
}

export function memoDateRole(memo: Memo): DateRole | undefined {
  const kind = memoKind(memo);
  if (kind === 'inbox' || !isPlannerDate(memo.targetDate)) return;
  if (!memo.planner) return kind === 'task' ? 'scheduled' : undefined;
  const role = memo.planner.dateRole;
  if (kind === 'note') return role === 'record' ? role : undefined;
  if (role === 'scheduled' || (role === 'deadline' && kind === 'task')) return role;
}

export function plannerWeek(reference: string): string[] {
  const date = parseLocalDate(reference);
  const offset = (date.getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, day) => getRelativeDateString(day - offset, date));
}

export function isPlannerDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && getLocalDateString(parseLocalDate(value)) === value;
}
