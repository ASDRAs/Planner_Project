'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { User } from '@supabase/supabase-js';
import MemoInput, { type CaptureSaveHandler, type CaptureSeed } from '@/components/MemoInput';
import Dashboard from '@/components/Dashboard';
import MemoList from '@/components/MemoList';
import DataSync from '@/components/DataSync';
import Auth from '@/components/Auth';
import ConfirmModal from '@/components/ConfirmModal';
import { getLocalDateString } from '@/lib/dateUtils';
import { isTauriRuntime } from '@/lib/gmail/client';
import { captureTagCandidates } from '@/lib/memo/classify/llm';
import { memoKind } from '@/lib/memo/planner';
import { fetchMemos, getLocalMemos, deleteMemo, undoMemoBatch, updateMemo, type Memo, type MemoSaveBatch } from '@/lib/storage';
import { supabase } from '@/lib/supabase';

const views = [
  ['today', '오늘', 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 12 2 2 4-4'],
  ['week', '주간', 'M8 2v4m8-4v4M3 10h18m-12 0v11m6-11v11M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z'],
  ['inbox', '인박스', 'M4 4h16l2 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5L4 4Zm-2 10h6l2 3h4l2-3h6'],
  ['notes', '노트', 'M6 3h9l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M8 12h7m-7 4h7'],
] as const;
type View = (typeof views)[number][0];
const subscribeToRuntime = () => () => {};
const isServerFloating = () => false;
const NOTICE_DURATION_MS = 3000;
const ACTION_NOTICE_DURATION_MS = 8000;

interface Notice {
  message: string;
  schedule?: { date?: string; batch: MemoSaveBatch };
}

function CaptureDialog({ seed, userId, existingNoteTags, onClose, onSave }: {
  seed: CaptureSeed;
  userId?: string;
  existingNoteTags: string[];
  onClose: () => void;
  onSave: CaptureSaveHandler;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="planner-dialog" aria-labelledby="capture-title" onClose={onClose}>
      <div className="flex items-center justify-between gap-3 pb-5">
        <h2 id="capture-title" className="text-xl font-bold">{seed.inbox ? '인박스 정리' : seed.note ? '노트에서 할 일 만들기' : '새 항목'}</h2>
        <button type="button" className="planner-icon-button" aria-label="입력 닫기" onClick={() => dialog.current?.close()}>×</button>
      </div>
      <MemoInput seed={seed} userId={userId} existingNoteTags={existingNoteTags} onSave={onSave} />
    </dialog>
  );
}

export default function Home() {
  const isFloating = useSyncExternalStore(subscribeToRuntime, isTauriRuntime, isServerFloating);
  const [view, setView] = useState<View>('today');
  const [today, setToday] = useState(getLocalDateString);
  const [reference, setReference] = useState(getLocalDateString);
  const [user, setUser] = useState<User | null>(null);
  const [memos, setMemos] = useState<Memo[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const [capture, setCapture] = useState<CaptureSeed | null>(null);
  const [focusedNoteId, setFocusedNoteId] = useState<string>();
  const [deleteTargetId, setDeleteTargetId] = useState<string>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [focusedNotice, setFocusedNotice] = useState<Notice | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>();
  const [undoing, setUndoing] = useState(false);
  const undoPending = useRef(false);
  const [isResettingPosition, setIsResettingPosition] = useState(false);
  const refreshId = useRef(0);
  const invalidateRefresh = useCallback(() => { ++refreshId.current; }, []);

  useEffect(() => {
    if (!notice || notice === focusedNotice || (notice.schedule && undoing)) return;
    const timer = window.setTimeout(() => setNotice((current) => current === notice ? null : current),
      notice.schedule ? ACTION_NOTICE_DURATION_MS : NOTICE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice, focusedNotice, undoing]);

  useEffect(() => {
    if (!highlightedIds?.size) return;
    const timer = window.setTimeout(() => setHighlightedIds((current) => current === highlightedIds ? undefined : current), NOTICE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedIds]);

  const showNotice = (message: string) => setNotice({ message });

  const load = useCallback(async (userId?: string) => {
    const current = ++refreshId.current;
    setMemos(getLocalMemos());
    if (!userId) {
      setIsSyncing(false);
      return;
    }
    setIsSyncing(true);
    try {
      const data = await fetchMemos(userId);
      if (current === refreshId.current) setMemos(data);
    } finally {
      if (current === refreshId.current) setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const refresh = () => {
      setToday(getLocalDateString());
      void load(user?.id);
    };
    const timer = window.setTimeout(refresh, 0);
    const updateDay = window.setInterval(() => setToday(getLocalDateString()), 30_000);
    return () => {
      invalidateRefresh();
      window.clearTimeout(timer);
      window.clearInterval(updateDay);
    };
  }, [invalidateRefresh, load, user?.id]);

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let focus: (() => Promise<void>) | undefined;
    let disposed = false;
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      if (!disposed) focus = () => getCurrentWindow().setFocus();
    }).catch(() => {});
    const handlePointer = () => { if (focus) void focus().catch(() => {}); };
    window.addEventListener('pointerdown', handlePointer, true);
    return () => {
      disposed = true;
      window.removeEventListener('pointerdown', handlePointer, true);
    };
  }, []);

  const refresh = useCallback(() => { setMemos(getLocalMemos()); }, []);
  const update = useCallback(async (id: string, changes: Partial<Memo>) => {
    await updateMemo(id, changes, user?.id);
    refresh();
  }, [refresh, user?.id]);

  const groups = useMemo(() => {
    const schedule: Memo[] = [];
    const inbox: Memo[] = [];
    const notes: Memo[] = [];
    for (const memo of memos) {
      const kind = memoKind(memo);
      if (kind === 'inbox') inbox.push(memo);
      else if (kind === 'note') notes.push(memo);
      else schedule.push(memo);
    }
    return { schedule, inbox, notes };
  }, [memos]);
  const existingNoteTags = useMemo(() => captureTagCandidates(groups.notes.flatMap((note) => note.tags)), [groups.notes]);

  const openNote = (id: string) => {
    if (!groups.notes.some((memo) => memo.id === id)) {
      showNotice('원본 노트를 찾을 수 없습니다.');
      return;
    }
    setFocusedNoteId(id);
    setView('notes');
  };

  const navigate = (nextView: View) => {
    setView(nextView);
    setFocusedNoteId(undefined);
  };

  const saved = (destination: View, date: string | undefined, batch: MemoSaveBatch, keepToday = false) => {
    setCapture(null);
    if (destination === 'week' && date) setReference(date);
    if (!keepToday) navigate(destination === 'week' && date === today ? 'today' : destination);
    if (destination === 'today' || destination === 'week') {
      setHighlightedIds(new Set(batch.saved.map((memo) => memo.id)));
      const message = destination === 'today' ? '할 일을 저장했습니다.'
        : batch.saved.length > 1 ? `일정 ${batch.saved.length}건을 저장했습니다.` : '일정을 저장했습니다.';
      setNotice({ message, schedule: { date, batch } });
    } else {
      showNotice(destination === 'notes' ? '노트에 저장했습니다.' : '인박스에 저장했습니다.');
    }
    refresh();
  };

  const undoSchedule = async (savedNotice: Notice) => {
    if (!savedNotice.schedule || undoPending.current) return;
    undoPending.current = true;
    setUndoing(true);
    let message: string;
    try {
      const undone = await undoMemoBatch(savedNotice.schedule.batch, user?.id);
      refresh();
      message = undone ? '방금 저장한 항목을 되돌렸습니다.' : '변경됐거나 아직 동기화되지 않은 항목이 있어 되돌리지 못했습니다.';
    } catch {
      message = '되돌리기 결과를 확인하지 못했습니다. 연결 상태를 확인해 주세요.';
    } finally {
      undoPending.current = false;
      setUndoing(false);
    }
    setNotice((current) => !current || current === savedNotice ? { message } : current);
  };

  const resetFloatingPosition = async () => {
    setIsResettingPosition(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('reset_floating_window_position');
      showNotice('플로팅 위치를 되돌렸습니다.');
    } catch {
      showNotice('플로팅 위치를 되돌리지 못했습니다.');
    } finally {
      setIsResettingPosition(false);
    }
  };

  return (
    <div className="planner-shell">
      <aside className="planner-sidebar">
        <div className="planner-brand">
          <span className="planner-mark" aria-hidden="true"><i /><i /><i /></span>
          <h1>플래너</h1>
        </div>
        <nav className="planner-nav" aria-label="플래너 화면">
          {views.map(([key, label, path]) => (
            <button key={key} aria-current={view === key ? 'page' : undefined} onClick={() => navigate(key)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
              <span>{label}</span>
              {key === 'inbox' && groups.inbox.length > 0 && <span className="planner-count">{groups.inbox.length}</span>}
            </button>
          ))}
        </nav>
      </aside>

      <div className="planner-workspace">
        <header className="planner-topbar">
          <div className="flex min-w-0 items-center gap-2">
            <span className="hidden text-sm font-medium text-[var(--text-muted)] sm:inline">{views.find(([key]) => key === view)?.[1]}</span>
            <span aria-live="polite" className="text-xs text-[var(--text-muted)]">{isSyncing || isBackgroundSyncing ? '동기화 중' : null}</span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            {isFloating && (
              <button type="button" className="planner-icon-button planner-floating-reset" aria-label="위치 되돌리기"
                title="위치 되돌리기" disabled={isResettingPosition} onClick={() => void resetFloatingPosition()}>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3" />
                  <circle cx="12" cy="12" r="2" />
                </svg>
              </button>
            )}
            <button className={'planner-button shrink-0' + (view === 'today' ? '' : ' planner-primary')} onClick={() => {
              if (view === 'today') document.querySelector<HTMLTextAreaElement>('#today-capture textarea')?.focus();
              else setCapture({});
            }}>+ 새 항목</button>
            <Auth />
          </div>
        </header>

        <main className="planner-content" data-view={view}>
          {view === 'today' && (
            <section id="today-capture" aria-label="빠른 입력" className="planner-quick-capture">
              <MemoInput inline userId={user?.id} existingNoteTags={existingNoteTags} onSave={(destination, date, batch) => saved(destination, date, batch, true)} />
            </section>
          )}
          {(view === 'today' || view === 'week') && (
            <Dashboard view={view} today={today} reference={reference} onReference={setReference} memos={groups.schedule} highlightedIds={highlightedIds}
              onAdd={(date) => setCapture({ date })}
              onOpenWeek={(date) => {
                setReference(date);
                navigate('week');
              }}
              actions={{
                onUpdate: update,
                onDelete: setDeleteTargetId,
                onOpenNote: openNote,
                onToggle: async (id) => {
                  const memo = groups.schedule.find((item) => item.id === id);
                  if (memo) await update(id, { completed: !memo.completed });
                },
              }}
            />
          )}

          {view === 'inbox' && (
            <section className="space-y-5" aria-labelledby="inbox-title">
              <div className="planner-view-heading"><h2 id="inbox-title">인박스</h2></div>
              <div className="planner-panel space-y-3">
                {groups.inbox.length === 0 && <p className="text-sm text-[var(--text-muted)]">정리할 항목이 없습니다.</p>}
                {groups.inbox.map((memo) => (
                  <article key={memo.id} className="planner-entry flex-wrap sm:flex-nowrap">
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm">{memo.content}</p>
                    <div className="flex shrink-0 gap-2">
                      <button className="planner-button" onClick={() => setCapture({ inbox: memo })}>정리하기</button>
                      <button className="planner-button" onClick={() => setDeleteTargetId(memo.id)}>삭제</button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {view === 'notes' && (
            <section className="space-y-5" aria-labelledby="notes-title">
              <div className="planner-view-heading"><h2 id="notes-title">노트</h2></div>
              <MemoList memos={groups.notes} onDelete={setDeleteTargetId} onRefresh={refresh} userId={user?.id}
                focusedNoteId={focusedNoteId} onCloseNote={() => setFocusedNoteId(undefined)} onCreateTask={(note) => setCapture({ note })} />
            </section>
          )}
        </main>
      </div>

      <div className="planner-notice">
        <div className={notice ? 'planner-notice-card' : undefined}
          onFocus={() => setFocusedNotice(notice)}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedNotice(null); }}>
          <p role="status">{notice?.message}</p>
          {notice?.schedule && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="planner-button" onClick={() => {
                const date = notice.schedule?.date;
                if (date) setReference(date);
                navigate(date ? 'week' : 'today');
                setFocusedNotice(null);
              }}>일정 보기</button>
              <button type="button" className="planner-button" disabled={undoing} onClick={() => void undoSchedule(notice)}>
                {undoing ? '되돌리는 중' : '되돌리기'}
              </button>
            </div>
          )}
        </div>
      </div>

      {capture && <CaptureDialog seed={capture} userId={user?.id} existingNoteTags={existingNoteTags} onSave={saved} onClose={() => setCapture(null)} />}
      <ConfirmModal
        isOpen={!!deleteTargetId}
        title="항목을 삭제할까요?"
        message="삭제한 항목은 목록에서 사라집니다."
        confirmText="삭제"
        cancelText="취소"
        onConfirm={() => {
          if (deleteTargetId) void deleteMemo(deleteTargetId, user?.id).then(refresh).catch(() => showNotice('삭제하지 못했습니다.'));
          setDeleteTargetId(undefined);
        }}
        onCancel={() => setDeleteTargetId(undefined)}
      />
      <DataSync onSyncComplete={refresh} userId={user?.id} isEnabled={!!user?.id} onSyncStateChange={setIsBackgroundSyncing} />
    </div>
  );
}
