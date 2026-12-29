'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { getLocalDateString, getRelativeDateString, parseLocalDate } from '@/lib/dateUtils';
import { isPlannerDate, memoDateRole, memoKind, plannerWeek } from '@/lib/memo/planner';
import type { Memo } from '@/lib/storage';

export interface ScheduleActions {
  onToggle: (id: string) => Promise<void>;
  onDelete: (id: string) => void;
  onUpdate: (id: string, changes: Partial<Memo>) => Promise<void>;
  onOpenNote: (id: string) => void;
}

const weekdayFormat = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' });
const headingFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const shortDate = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric' });

function dateText(value: string) {
  return isPlannerDate(value) ? shortDate.format(parseLocalDate(value)) : value;
}

function sortEntries(a: Memo, b: Memo) {
  return (a.planner?.time ?? '').localeCompare(b.planner?.time ?? '') || (a.order ?? 0) - (b.order ?? 0);
}

function Entry({ memo, actions, dragHandle, highlighted }: {
  memo: Memo; actions: ScheduleActions; dragHandle?: ReactNode; highlighted?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(memo.content);
  const [date, setDate] = useState(memoDateRole(memo) ? memo.targetDate : '');
  const [time, setTime] = useState(memo.planner?.time ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const appointment = memoKind(memo) === 'appointment';
  const sourceNoteId = memo.planner?.sourceNoteId;

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await operation();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={'planner-entry planner-schedule-entry ' + (appointment ? 'planner-event' : '')} data-recently-added={highlighted || undefined}>
      {editing ? (
        <form className="min-w-0 flex-1 space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim() || (appointment && !date)) return;
          void run(async () => {
            await actions.onUpdate(memo.id, {
              content: title.trim(),
              ...(date ? { targetDate: date } : {}),
              planner: {
                ...memo.planner,
                kind: appointment ? 'appointment' : 'task',
                dateRole: date ? memoDateRole(memo) ?? 'scheduled' : undefined,
                time: date ? time || undefined : undefined,
              },
            });
            setEditing(false);
          });
        }}>
          <input className="planner-input w-full" autoFocus aria-label="제목" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <input className="planner-input min-w-0 max-w-full" aria-label="날짜" type="date" required={appointment} value={date} onChange={(e) => setDate(e.target.value)} />
            {date && <input className="planner-input min-w-0 max-w-full" aria-label="시간" type="time" value={time} onChange={(e) => setTime(e.target.value)} />}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="planner-button planner-primary" disabled={busy}>저장</button>
            <button className="planner-button" type="button" onClick={() => setEditing(false)}>취소</button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex min-w-0 items-start gap-2">
            {!appointment && <button aria-label={memo.completed ? '완료 취소' : '완료 처리'} aria-pressed={memo.completed}
              className="planner-check" disabled={busy} onClick={() => void run(() => actions.onToggle(memo.id))}>{memo.completed ? '✓' : ''}</button>}
            <div className="min-w-0 flex-1 space-y-1">
              {(appointment || memo.planner?.time) && <p className="text-xs font-semibold tabular-nums text-[var(--accent)]">{memo.planner?.time || '종일'}</p>}
              <p className={'planner-memo-text text-sm font-semibold ' + (memo.completed && !appointment ? 'text-[var(--text-muted)] line-through' : '')}>{memo.content}</p>
              {(memoDateRole(memo) === 'deadline' || memo.folder) && (
                <div className="planner-memo-text flex flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                  {memoDateRole(memo) === 'deadline' && <span className="text-[var(--danger)]">마감 {dateText(memo.targetDate)}</span>}
                  {memo.folder && <span>{memo.folder}</span>}
                </div>
              )}
            </div>
          </div>
          <div className="planner-entry-actions">
            {sourceNoteId && <button className="underline hover:text-[var(--accent)]" onClick={() => actions.onOpenNote(sourceNoteId)}>원본 노트</button>}
            <button className="hover:text-[var(--accent)]" onClick={() => {
              setTitle(memo.content);
              setDate(memoDateRole(memo) ? memo.targetDate : '');
              setTime(memo.planner?.time ?? '');
              setEditing(true);
            }}>수정</button>
            <button className="hover:text-[var(--danger)]" onClick={() => actions.onDelete(memo.id)}>삭제</button>
            {dragHandle}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-xs text-[var(--danger)]">변경사항을 저장하지 못했습니다.</p>}
    </article>
  );
}

function WeekEntry({ memo, actions, highlighted }: { memo: Memo; actions: ScheduleActions; highlighted?: boolean }) {
  const { setNodeRef, isDragging, attributes, listeners, transform } = useDraggable({ id: memo.id });
  return (
    <div ref={setNodeRef} id={'planner-week-entry-' + memo.id} tabIndex={-1}
      style={{ transform: CSS.Translate.toString(transform) }} className={isDragging ? 'pointer-events-none relative z-10 opacity-70' : undefined}>
      <Entry memo={memo} actions={actions} highlighted={highlighted} dragHandle={
        <button className="touch-none cursor-grab hover:text-[var(--accent)]" {...attributes} {...listeners} aria-label="날짜 이동">이동</button>
      } />
    </div>
  );
}

function WeekDay({ day, current, memos, actions, onAdd, highlightedIds }: {
  day: string; current: boolean; memos: Memo[]; actions: ScheduleActions; onAdd: (date: string) => void;
  highlightedIds?: ReadonlySet<string>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: day });
  const date = parseLocalDate(day);
  return (
    <section ref={setNodeRef} className="planner-day" data-current={current || undefined} data-drop={isOver || undefined}>
      <header className="flex justify-between gap-1.5">
        <h3 className="flex items-baseline gap-2">
          <span className="text-xs font-medium text-[var(--text-muted)]">{weekdayFormat.format(date)}</span>
          <span className="text-xl font-semibold tabular-nums">{date.getDate()}</span>
        </h3>
        <button className="planner-icon-button" aria-label={day + '에 추가'} onClick={() => onAdd(day)}>+</button>
      </header>
      <div className="space-y-2">
        {memos.map((memo) => <WeekEntry key={memo.id} memo={memo} actions={actions} highlighted={highlightedIds?.has(memo.id)} />)}
      </div>
    </section>
  );
}

interface DashboardProps {
  view: 'today' | 'week';
  memos: Memo[];
  today: string;
  reference: string;
  actions: ScheduleActions;
  highlightedIds?: ReadonlySet<string>;
  onReference: (date: string) => void;
  onOpenWeek: (date: string) => void;
  onAdd: (date: string) => void;
}

function NearbyAgenda({ today, itemsOn, onOpenWeek, highlightedIds }: {
  today: string; itemsOn: (day: string) => Memo[]; onOpenWeek: (day: string) => void;
  highlightedIds?: ReadonlySet<string>;
}) {
  const reference = parseLocalDate(today);
  const days = Array.from({ length: 7 }, (_, index) => getRelativeDateString(index - 3, reference));

  return (
    <section aria-labelledby="nearby-agenda-heading" className="planner-panel planner-nearby">
      <header className="planner-nearby-header">
        <h3 id="nearby-agenda-heading">앞뒤 3일 일정</h3>
        <span>{dateText(days[0])} – {dateText(days[6])}</span>
      </header>
      <ul className="planner-nearby-days">
        {days.map((day) => {
          const date = parseLocalDate(day);
          const items = itemsOn(day);
          return (
            <li key={day} data-current={day === today || undefined}>
              <button className="planner-nearby-date" aria-label={headingFormat.format(date) + ' 주간 보기'}
                aria-current={day === today ? 'date' : undefined}
                onClick={() => onOpenWeek(day)}>
                <time dateTime={day}>
                  <strong>{date.getDate()}</strong>
                  <span>{weekdayFormat.format(date)}</span>
                </time>
              </button>
              <div className="min-w-0">
                {day === today && <span className="planner-nearby-today">오늘</span>}
                {items.length > 0 ? (
                  <ul className="planner-nearby-items">
                    {items.map((memo) => {
                      const role = memoDateRole(memo);
                      const time = memo.planner?.time;
                      return (
                        <li key={memo.id} className="planner-nearby-item" data-role={role} data-recently-added={highlightedIds?.has(memo.id) || undefined}>
                          {(time || role === 'deadline') && <span className="planner-nearby-time">{time || '마감'}</span>}
                          <span className={'planner-memo-text min-w-0' + (memo.completed ? ' text-[var(--text-muted)] line-through' : '')}>{memo.content}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="planner-nearby-empty">일정 없음</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function Dashboard({ view, memos, today, reference, actions, onReference, onOpenWeek, onAdd, highlightedIds }: DashboardProps) {
  const [moveError, setMoveError] = useState(false);
  const [search, setSearch] = useState('');
  const searchFocus = useRef<string | null>(null);
  useEffect(() => {
    if (view !== 'week' || !searchFocus.current) return;
    const target = document.getElementById('planner-week-entry-' + searchFocus.current);
    if (target) {
      target.focus();
      searchFocus.current = null;
    }
  }, [view, reference, search]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const scheduled = memos.filter((memo) => !!memoDateRole(memo));
  const itemsOn = (day: string) => scheduled.filter((memo) => memo.targetDate === day).sort(sortEntries);
  if (view === 'week') {
    const days = plannerWeek(reference);
    const first = parseLocalDate(days[0]);
    const query = search.trim().toLocaleLowerCase();
    const matches = query ? scheduled.filter((memo) => memo.content.split('\n')[0].toLocaleLowerCase().includes(query))
      .sort((a, b) => a.targetDate.localeCompare(b.targetDate) || sortEntries(a, b)) : [];
    return (
      <section aria-labelledby="schedule-heading" className="planner-schedule space-y-5">
        <div className="planner-view-heading">
          <div>
            <p className="planner-kicker">{first.getFullYear()}년</p>
            <h2 id="schedule-heading">{dateText(days[0])} – {dateText(days[6])}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="planner-button" onClick={() => onReference(getRelativeDateString(-7, first))}>이전 주</button>
            <button className="planner-button" onClick={() => onReference(today)}>이번 주</button>
            <button className="planner-button" onClick={() => onReference(getRelativeDateString(7, first))}>다음 주</button>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input type="search" aria-label="일정 검색" placeholder="일정 제목 검색" value={search}
              className="planner-input min-w-0 w-full sm:max-w-72" onChange={(event) => setSearch(event.target.value)} />
          </div>
          {query && (matches.length ? (
            <ul aria-label="일정 검색 결과" className="planner-panel planner-week-search-results">
              {matches.map((memo) => (
                <li key={memo.id}>
                  <button type="button" className="planner-button flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-left"
                    onClick={() => {
                      searchFocus.current = memo.id;
                      onReference(memo.targetDate);
                      setSearch('');
                    }}>
                    <span className="planner-memo-text min-w-0">{memo.content.split('\n')[0]}</span>
                    <time dateTime={memo.targetDate} className="text-xs text-[var(--text-muted)]">
                      {memo.targetDate} {memo.planner?.time}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p role="status" className="text-sm text-[var(--text-muted)]">검색 결과가 없습니다.</p>)}
        </div>
        {moveError && <p role="alert" className="text-sm text-[var(--danger)]">일정을 이동하지 못했습니다.</p>}
        <DndContext sensors={sensors} collisionDetection={(args) => args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)} onDragEnd={({ active, over }) => {
          if (!over || !isPlannerDate(String(over.id))) return;
          const memo = memos.find((item) => item.id === active.id);
          if (!memo || memo.targetDate === over.id) return;
          setMoveError(false);
          void actions.onUpdate(memo.id, { targetDate: String(over.id) }).catch(() => setMoveError(true));
        }}>
          <div className="planner-week-grid">
            {days.map((day) => <WeekDay key={day} day={day} current={day === today} onAdd={onAdd} actions={actions}
              memos={itemsOn(day)} highlightedIds={highlightedIds} />)}
          </div>
        </DndContext>
      </section>
    );
  }

  const todayItems = itemsOn(today);
  const tasks = memos.filter((memo) => memoKind(memo) === 'task');
  const activeToday = todayItems.filter((memo) => memoKind(memo) === 'task' && !memo.completed);
  const overdue = tasks.filter((memo) => !memo.completed && memoDateRole(memo) && memo.targetDate < today);
  const unscheduled = tasks.filter((memo) => !memo.completed && !memoDateRole(memo));
  const appointments = todayItems.filter((memo) => memoKind(memo) === 'appointment');
  const done = todayItems.filter((memo) => memoKind(memo) === 'task' && memo.completed);
  const group = (label: string, items: Memo[], empty?: string) => (
    <section className="planner-panel space-y-3">
      <h3 className="flex items-center gap-2 text-base font-semibold">{label}<span className="planner-count">{items.length}</span></h3>
      {items.length ? items.map((memo) => <Entry key={memo.id} memo={memo} actions={actions} highlighted={highlightedIds?.has(memo.id)} />) : <p className="text-sm text-[var(--text-muted)]">{empty}</p>}
    </section>
  );

  return (
    <section aria-labelledby="schedule-heading" className="planner-schedule space-y-5">
      <div className="planner-view-heading planner-today-heading">
        <div>
          <p className="planner-kicker">오늘</p>
          <h2 id="schedule-heading">{headingFormat.format(parseLocalDate(today || getLocalDateString()))}</h2>
        </div>
        <button className="planner-button" onClick={() => onAdd(today)}>오늘에 추가</button>
      </div>
      <div className="planner-today-layout">
        <div className="planner-today-summary grid gap-4">
          {group('오늘 일정', appointments, '오늘 등록된 일정이 없습니다.')}
          {group('오늘 할 일', activeToday, '오늘 등록된 할 일이 없습니다.')}
        </div>
        <NearbyAgenda today={today} itemsOn={itemsOn} onOpenWeek={onOpenWeek} highlightedIds={highlightedIds} />
        {(overdue.length > 0 || unscheduled.length > 0 || done.length > 0) && (
          <div className="planner-today-more grid gap-4">
            {overdue.length > 0 && group('밀린 할 일', overdue)}
            {unscheduled.length > 0 && group('날짜 없는 할 일', unscheduled)}
            {done.length > 0 && group('오늘 완료', done)}
          </div>
        )}
      </div>
    </section>
  );
}
