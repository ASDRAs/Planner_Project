import { Category, Priority } from './classifier';
import { supabase } from './supabase';
import { getLocalDateString } from './dateUtils';
import { decodePlannerTags, encodePlannerTags, normalizePlannerFields, type PlannerFields } from './memo/planner';
import {
  LOCAL_DELETED_MEMO_STORAGE_KEY,
  LOCAL_MEMO_STORAGE_KEY,
} from './constants';

export type SyncStatus = 'synced' | 'pending';

export interface Memo {
  id: string;
  content: string;
  category: Category;
  priority: Priority;
  tags: string[];
  createdAt: number;
  targetDate: string;
  completed: boolean;
  userId?: string;
  folder?: string;
  order?: number;
  updatedAt?: number;
  deletedAt?: number;
  syncStatus?: SyncStatus;
  planner?: PlannerFields;
}

type StoredMemo = Omit<Partial<Memo>, 'category'> & {
  category?: Category | 'STUDY';
  subject?: string;
};

type RemoteMemo = Omit<Memo, 'syncStatus' | 'folder' | 'deletedAt' | 'planner'> & {
  folder: string | null;
  deletedAt: number | null;
};

const DEFAULT_TIMEOUT_MS = 8000;
const FAST_FETCH_TIMEOUT_MS = 3000;

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;

  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sortByOrder(memos: Memo[]): Memo[] {
  return [...memos].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function isActiveMemo(memo: Memo, deletedIds: string[]): boolean {
  if (memo.deletedAt) return false;
  if (deletedIds.length === 0) return true;
  return !deletedIds.includes(memo.id);
}

function filterDeletedMemos(memos: Memo[], deletedIds: string[]): Memo[] {
  const deletedSet = new Set(deletedIds);
  return memos.filter((memo) => !memo.deletedAt && !deletedSet.has(memo.id));
}

function getMemoVersion(memo: Partial<Memo>): number {
  return Math.max(memo.updatedAt ?? 0, memo.deletedAt ?? 0, memo.createdAt ?? 0);
}

function normalizeMemo(memo: StoredMemo, userId?: string): Memo {
  const createdAt = typeof memo.createdAt === 'number' ? memo.createdAt : Date.now();

  return {
    id: memo.id || crypto.randomUUID(),
    content: memo.content || memo.subject || '',
    category: memo.category === 'STUDY' ? 'VAULT' : memo.category || 'THOUGHT',
    priority: memo.priority || 'Medium',
    tags: Array.isArray(memo.tags) ? memo.tags : [],
    createdAt,
    updatedAt: typeof memo.updatedAt === 'number' ? memo.updatedAt : createdAt,
    targetDate: memo.targetDate || getLocalDateString(),
    completed: !!memo.completed,
    userId: userId || memo.userId || undefined,
    folder: memo.folder || undefined,
    order: typeof memo.order === 'number' ? memo.order : 0,
    deletedAt: typeof memo.deletedAt === 'number' ? memo.deletedAt : undefined,
    syncStatus: memo.syncStatus,
    planner: normalizePlannerFields(memo.planner),
  };
}

function dedupeMemosByNewestVersion(memos: StoredMemo[]): Memo[] {
  const deduped = new Map<string, Memo>();

  for (const memo of memos.map((item) => normalizeMemo(item))) {
    const existing = deduped.get(memo.id);
    if (!existing || getMemoVersion(memo) >= getMemoVersion(existing)) {
      deduped.set(memo.id, memo);
    }
  }

  return Array.from(deduped.values());
}

function readStoredMemos(): Memo[] {
  if (typeof window === 'undefined') return [];
  const parsed = parseJson<unknown>(localStorage.getItem(LOCAL_MEMO_STORAGE_KEY), []);
  return Array.isArray(parsed) ? dedupeMemosByNewestVersion(parsed as StoredMemo[]) : [];
}

function writeStoredMemos(memos: Memo[]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify(dedupeMemosByNewestVersion(memos)));
}

async function withTimeout<T>(
  promise: PromiseLike<T>,
  ms = DEFAULT_TIMEOUT_MS,
  controller?: AbortController,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error('Server Connection Timeout'));
      controller?.abort();
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchRemoteMemos(userId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Memo[]> {
  const { data, error } = await withTimeout(
    supabase.from('memos').select('*').eq('userId', userId).order('order', { ascending: true }),
    timeoutMs
  );

  if (error) throw error;
  return ((data as StoredMemo[]) ?? []).map((memo) => fromRemoteMemo(memo, userId));
}

function fromRemoteMemo(memo: StoredMemo, userId: string): Memo {
  return normalizeMemo({
    ...memo,
    ...decodePlannerTags(Array.isArray(memo.tags) ? memo.tags : []),
  }, userId);
}

function toRemoteMemo(memo: Memo, userId: string): RemoteMemo {
  const normalized = normalizeMemo(memo, userId);
  return {
    id: normalized.id,
    content: normalized.content,
    category: normalized.category,
    priority: normalized.priority,
    tags: encodePlannerTags(normalized.tags, normalized.planner),
    createdAt: normalized.createdAt,
    targetDate: normalized.targetDate,
    completed: normalized.completed,
    userId,
    folder: normalized.folder ?? null,
    order: normalized.order,
    deletedAt: normalized.deletedAt ?? null,
    updatedAt: normalized.updatedAt ?? getMemoVersion(normalized),
  };
}

function getRawLocalMemos(): Memo[] {
  return readStoredMemos();
}

function saveRawLocalMemos(memos: Memo[]): void {
  writeStoredMemos(memos);
}

function markMemosSynced(memos: Memo[]): void {
  if (memos.length === 0) return;
  const syncedVersions = new Map(memos.map((memo) => [memo.id, getMemoVersion(memo)]));
  saveRawLocalMemos(getRawLocalMemos().map((memo) =>
    syncedVersions.get(memo.id) === getMemoVersion(memo) ? { ...memo, syncStatus: 'synced' } : memo
  ));
}

export function getDeletedIds(): string[] {
  if (typeof window === 'undefined') return [];

  const parsed = parseJson<unknown>(localStorage.getItem(LOCAL_DELETED_MEMO_STORAGE_KEY), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((id): id is string => typeof id === 'string');
}

function saveDeletedIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  const uniqueIds = Array.from(new Set(ids));
  localStorage.setItem(LOCAL_DELETED_MEMO_STORAGE_KEY, JSON.stringify(uniqueIds));
}

export function getLocalMemos(): Memo[] {
  return sortByOrder(readStoredMemos().filter((memo) => isActiveMemo(memo, getDeletedIds())));
}

export function saveLocalMemos(memos: Memo[]): void {
  const activeIds = new Set(memos.map((memo) => memo.id));
  const existingTombstones = getRawLocalMemos().filter(
    (memo) => memo.deletedAt && !activeIds.has(memo.id)
  );
  writeStoredMemos([...existingTombstones, ...filterDeletedMemos(memos, getDeletedIds())]);
}

export async function fetchMemos(userId?: string): Promise<Memo[]> {
  const localMemos = sortByOrder(getLocalMemos());
  if (!userId) return localMemos;

  try {
    await syncMemos(userId, FAST_FETCH_TIMEOUT_MS);
    return sortByOrder(getLocalMemos());
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.warn('[Storage] Server sync failed, using local cache:', error.message);
    }
    return localMemos;
  }
}

export async function saveMemo(memoData: Partial<Memo>, userId?: string): Promise<Memo> {
  const [memo] = await saveMemos([memoData], userId);
  return memo;
}

export async function saveMemos(memosData: Partial<Memo>[], userId?: string, inboxId?: string): Promise<Memo[]> {
  return (await saveMemoBatch(memosData, userId, inboxId)).saved;
}

export interface MemoSaveBatch {
  saved: Memo[];
  originalInbox?: Memo;
}

export async function saveMemoBatch(memosData: Partial<Memo>[], userId?: string, inboxId?: string): Promise<MemoSaveBatch> {
  if (memosData.length === 0) return { saved: [] };

  const localMemos = getLocalMemos();
  const inbox = inboxId ? localMemos.find((memo) => memo.id === inboxId && memo.planner?.kind === 'inbox') : undefined;
  if (inboxId && !inbox) throw new Error('이미 정리되었거나 삭제된 인박스 항목입니다.');
  const maxOrder = localMemos.reduce((max, memo) => Math.max(max, memo.order ?? 0), 0);
  const now = Date.now();
  const defaultDate = getLocalDateString(new Date(now));

  const newMemos: Memo[] = memosData.map((memoData, index) => ({
    ...memoData,
    id: index === 0 && inbox ? inbox.id : crypto.randomUUID(),
    content: memoData.content || '',
    category: memoData.category || 'THOUGHT',
    priority: memoData.priority || 'Medium',
    tags: memoData.tags || [],
    createdAt: index === 0 && inbox ? inbox.createdAt : now,
    updatedAt: index === 0 && inbox ? Math.max(now, getMemoVersion(inbox) + 1) : now,
    targetDate: memoData.targetDate || defaultDate,
    completed: false,
    order: index === 0 && inbox ? inbox.order : maxOrder + index + 1,
    userId: userId || undefined,
    syncStatus: userId ? 'pending' : 'synced',
  }));

  saveRawLocalMemos([...getRawLocalMemos().filter((memo) => memo.id !== inboxId), ...newMemos]);

  if (userId) {
    try {
      const { error } = await withTimeout(supabase.from('memos').upsert(newMemos.map((memo) => toRemoteMemo(memo, userId))));
      if (error) throw error;
      markMemosSynced(newMemos);
      return { saved: newMemos.map((memo) => ({ ...memo, syncStatus: 'synced' })), originalInbox: inbox };
    } catch (error: unknown) {
      if (error instanceof Error) {
        console.error(`Save failed on server: ${error.message}`);
      }
    }
  }

  return { saved: newMemos, originalInbox: inbox };
}

function stillMatchesSave(current: Memo | undefined, saved: Memo, deletedIds: string[], userId?: string): boolean {
  return !!current && isActiveMemo(current, deletedIds) && current.userId === userId && saved.userId === userId &&
    JSON.stringify(toRemoteMemo(current, userId ?? '')) === JSON.stringify(toRemoteMemo(saved, userId ?? ''));
}

const activeMemoUndos = new Map<string, Promise<boolean>>();

export async function undoMemoBatch(batch: MemoSaveBatch, userId?: string): Promise<boolean> {
  if (!userId) return performMemoUndo(batch);
  if (activeMemoUndos.has(userId)) return false;

  const undo = Promise.resolve(activeMemoSyncs.get(userId))
    .then(() => performMemoUndo(batch, userId))
    .finally(() => activeMemoUndos.delete(userId));
  activeMemoUndos.set(userId, undo);
  return undo;
}

async function performMemoUndo({ saved, originalInbox }: MemoSaveBatch, userId?: string): Promise<boolean> {
  const stored = getRawLocalMemos();
  const deletedIds = getDeletedIds();
  const currentById = new Map(stored.map((memo) => [memo.id, memo]));
  if (!saved.length || saved.some((memo) => !stillMatchesSave(currentById.get(memo.id), memo, deletedIds, userId))) {
    return false;
  }

  if (!userId) {
    const savedById = new Map(saved.map((memo) => [memo.id, memo]));
    const undone = stored.filter((memo) => !savedById.has(memo.id));
    const converted = originalInbox && savedById.get(originalInbox.id);
    if (originalInbox && converted) {
      const updatedAt = Math.max(Date.now(), getMemoVersion(converted) + 1);
      undone.push({ ...originalInbox, updatedAt, syncStatus: 'synced' });
    }
    saveRawLocalMemos(undone);
    return true;
  }

  // An unconfirmed save may still exist only on this device. A stale cloud
  // inbox row must not replace a newer local conversion that has yet to sync.
  if (saved.some((memo) => currentById.get(memo.id)?.syncStatus !== 'synced')) return false;

  const controller = new AbortController();
  const { data, error } = await withTimeout(
    supabase.rpc('undo_memo_batch', {
      expected_rows: saved.map((memo) => toRemoteMemo(memo, userId)),
      original_inbox: originalInbox ? toRemoteMemo(originalInbox, userId) : null,
    }).abortSignal(controller.signal),
    DEFAULT_TIMEOUT_MS,
    controller,
  );
  if (error) throw error;
  if (!data || (data.status !== 'undone' && data.status !== 'conflict') || !Array.isArray(data.rows)) {
    throw new Error('Invalid undo response');
  }
  const savedById = new Map(saved.map((memo) => [memo.id, memo]));
  const remoteById = new Map<string, Memo>();
  for (const row of data.rows as StoredMemo[]) {
    if (row?.id && row.userId === userId && savedById.has(row.id)) {
      remoteById.set(row.id, fromRemoteMemo(row, userId));
    }
  }
  if (data.status === 'undone' && remoteById.size !== saved.length) {
    throw new Error('Incomplete undo response');
  }

  // Adopt the server's rows even on conflict. The saved local snapshot may have
  // a later clock than the other device's edit and would otherwise win sync.
  const latestDeletedIds = getDeletedIds();
  saveRawLocalMemos(getRawLocalMemos().map((current) => {
    const baseline = savedById.get(current.id);
    const remote = remoteById.get(current.id);
    return baseline && remote && stillMatchesSave(current, baseline, latestDeletedIds, userId)
      ? { ...remote, syncStatus: 'synced' }
      : current;
  }));
  return data.status === 'undone';
}

export async function updateMemo(id: string, updates: Partial<Memo>, userId?: string): Promise<void> {
  const memos = getRawLocalMemos();
  const index = memos.findIndex((memo) => memo.id === id);
  if (index !== -1) {
    const updatedMemo: Memo = {
      ...memos[index],
      ...updates,
      updatedAt: Math.max(Date.now(), getMemoVersion(memos[index]) + 1),
      syncStatus: userId ? 'pending' : 'synced',
    };
    memos[index] = updatedMemo;
    saveRawLocalMemos(memos);

    if (userId) {
      try {
        const { error } = await withTimeout(supabase.from('memos').upsert([toRemoteMemo(updatedMemo, userId)]));
        if (error) throw error;
        markMemosSynced([updatedMemo]);
      } catch {
        console.warn('Update failed on server.');
      }
    }
  }
}

export async function deleteMemo(id: string, userId?: string): Promise<void> {
  const memos = getRawLocalMemos();
  const index = memos.findIndex((memo) => memo.id === id);
  if (index === -1) return;

  if (!userId) {
    saveRawLocalMemos(memos.filter((memo) => memo.id !== id));
    return;
  }

  const now = Math.max(Date.now(), getMemoVersion(memos[index]) + 1);
  const tombstone: Memo = {
    ...memos[index],
    updatedAt: now,
    deletedAt: now,
    syncStatus: 'pending',
  };
  memos[index] = tombstone;
  saveRawLocalMemos(memos);

  try {
    const { error } = await withTimeout(supabase.from('memos').upsert([toRemoteMemo(tombstone, userId)]));
    if (error) throw error;
    markMemosSynced([tombstone]);
  } catch (error: unknown) {
    console.warn('[Storage] Server delete failed, will retry on sync:', error);
  }
}

export async function syncToCloud(userId: string): Promise<void> {
  const localMemos = getLocalMemos();
  if (localMemos.length === 0) return;

  try {
    const { error } = await withTimeout(
      supabase.from('memos').upsert(localMemos.map((memo) => toRemoteMemo(memo, userId)))
    );
    if (error) throw error;
    markMemosSynced(localMemos);
  } catch {
    console.error('Cloud backup failed.');
  }
}

export async function importMemosFromJson(json: string, userId?: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('Backup file format is invalid.');
    }

    const existing = getRawLocalMemos();
    const processed: Memo[] = parsed.map((memo: StoredMemo) => {
      // A dated backup cannot be inferred from the time it was imported.
      const createdAt = memo.createdAt ?? memo.updatedAt ?? (memo.id ? 0 : undefined);
      return {
        ...normalizeMemo({ ...memo, createdAt }, userId),
        syncStatus: userId ? 'pending' : 'synced',
      };
    });

    // Prefer the existing record on equal versions, including deletion tombstones.
    saveRawLocalMemos([...processed, ...existing]);
    if (userId) {
      await activeMemoSyncs.get(userId);
      await syncMemos(userId);
    }
    return true;
  } catch (error: unknown) {
    if (error instanceof Error) {
      alert(`Import failed: ${error.message}`);
    }
    return false;
  }
}

export function exportMemosToJson(): string {
  return JSON.stringify(getLocalMemos(), null, 2);
}

export interface SyncResult {
  ok: boolean;
  pulled?: number;
  pushed?: number;
  conflicts?: number;
}

interface MemoMergePlan {
  merged: Memo[];
  push: Memo[];
  pulled: number;
  conflicts: number;
}

function buildMemoMergePlan(localMemos: Memo[], remoteMemos: Memo[], userId: string): MemoMergePlan {
  const localById = new Map(localMemos.map((memo) => [memo.id, normalizeMemo(memo, userId)]));
  const remoteById = new Map(remoteMemos.map((memo) => [memo.id, normalizeMemo(memo, userId)]));
  const ids = new Set([...localById.keys(), ...remoteById.keys()]);
  const merged: Memo[] = [];
  const push: Memo[] = [];
  let pulled = 0;
  let conflicts = 0;

  for (const id of ids) {
    const local = localById.get(id);
    const remote = remoteById.get(id);

    if (local && !remote) {
      if (local.deletedAt) {
        push.push(local);
        merged.push(local);
      } else {
        push.push(local);
        merged.push({ ...local, syncStatus: 'pending' });
      }
      continue;
    }

    if (!local && remote) {
      merged.push({ ...remote, syncStatus: 'synced' });
      pulled += remote.deletedAt ? 0 : 1;
      continue;
    }

    if (!local || !remote) continue;

    const localVersion = getMemoVersion(local);
    const remoteVersion = getMemoVersion(remote);
    if (localVersion > remoteVersion) {
      push.push(local);
      merged.push({ ...local, syncStatus: 'pending' });
      if (remoteVersion > 0) conflicts += 1;
    } else if (remoteVersion > localVersion) {
      merged.push({ ...remote, syncStatus: 'synced' });
      pulled += remote.deletedAt ? 0 : 1;
      if (localVersion > 0 && local.syncStatus === 'pending') conflicts += 1;
    } else {
      merged.push({ ...remote, syncStatus: 'synced' });
    }
  }

  return { merged, push, pulled, conflicts };
}

const activeMemoSyncs = new Map<string, Promise<SyncResult>>();

export function syncMemos(userId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<SyncResult> {
  const active = activeMemoSyncs.get(userId);
  if (active) return active;
  const undo = activeMemoUndos.get(userId);
  const sync = (undo ? undo.catch(() => {}).then(() => performMemoSync(userId, timeoutMs)) : performMemoSync(userId, timeoutMs))
    .finally(() => activeMemoSyncs.delete(userId));
  activeMemoSyncs.set(userId, sync);
  return sync;
}

async function performMemoSync(userId: string, timeoutMs: number): Promise<SyncResult> {
  try {
    const pendingDeletedIds = getDeletedIds();
    if (pendingDeletedIds.length > 0) {
      const controller = new AbortController();
      const { error: deleteError } = await withTimeout(
        supabase.from('memos').delete().in('id', pendingDeletedIds).eq('userId', userId).abortSignal(controller.signal),
        timeoutMs,
        controller,
      );

      if (deleteError) throw deleteError;

      const pendingDeletedIdSet = new Set(pendingDeletedIds);
      saveRawLocalMemos(getRawLocalMemos().filter((memo) => !pendingDeletedIdSet.has(memo.id)));
      saveDeletedIds(getDeletedIds().filter((id) => !pendingDeletedIdSet.has(id)));
    }

    const remoteMemos = await fetchRemoteMemos(userId, timeoutMs);
    const localMemosForMerge = getRawLocalMemos();
    const plan = buildMemoMergePlan(localMemosForMerge, remoteMemos, userId);

    if (plan.push.length > 0) {
      const { error: pushError } = await withTimeout(
        supabase.from('memos').upsert(plan.push.map((memo) => toRemoteMemo(memo, userId)))
      );
      if (pushError) throw pushError;
    }

    const pushedIds = new Set(plan.push.map((memo) => memo.id));
    const mergedById = new Map(plan.merged.map((memo) => [
      memo.id,
      pushedIds.has(memo.id) ? { ...memo, syncStatus: 'synced' as const } : memo,
    ]));
    const beforeById = new Map(localMemosForMerge.map((memo) => [memo.id, memo]));
    // The user may have saved another item while the remote write was in flight.
    const latestMemos = getRawLocalMemos();
    const latestIds = new Set(latestMemos.map((memo) => memo.id));
    for (const id of beforeById.keys()) {
      if (!latestIds.has(id)) mergedById.delete(id);
    }
    for (const latest of latestMemos) {
      const before = beforeById.get(latest.id);
      if (!before || getMemoVersion(latest) !== getMemoVersion(before)) {
        mergedById.set(latest.id, latest);
      }
    }
    saveRawLocalMemos([...mergedById.values()]);

    return { ok: true, pulled: plan.pulled, pushed: plan.push.length, conflicts: plan.conflicts };
  } catch (error: unknown) {
    console.error('[Storage] Sync failed:', error);
    return { ok: false };
  }
}

export async function updateMemosOrder(orderedMemos: Memo[], userId?: string): Promise<void> {
  const now = Date.now();
  const updatedMemos = orderedMemos.map((memo) => ({
    ...memo,
    updatedAt: now,
    syncStatus: userId ? ('pending' as const) : ('synced' as const),
  }));
  const existingMemos = getRawLocalMemos();
  const existingIds = new Set(existingMemos.map((memo) => memo.id));
  const updatedById = new Map(updatedMemos.map((memo) => [memo.id, memo]));
  const mergedMemos = [
    ...existingMemos.map((memo) => updatedById.get(memo.id) ?? memo),
    ...updatedMemos.filter((memo) => !existingIds.has(memo.id)),
  ];

  saveRawLocalMemos(mergedMemos);

  if (!userId) return;

  try {
    const { error } = await withTimeout(
      supabase.from('memos').upsert(updatedMemos.map((memo) => toRemoteMemo(memo, userId)))
    );
    if (error) throw error;
    markMemosSynced(updatedMemos);
  } catch {
    // intentionally ignored; local state already updated
  }
}

export async function mergeMemos(ids: string[], userId?: string): Promise<void> {
  const localMemos = getLocalMemos();
  const selectedMemos = localMemos
    .filter((memo) => ids.includes(memo.id))
    .sort((a, b) => a.createdAt - b.createdAt);

  if (selectedMemos.length < 2) return;

  const mergedContent = selectedMemos.map((memo) => memo.content).join('\n---\n');
  const baseMemo = selectedMemos[0];

  const newMemo = await saveMemo(
    {
      content: mergedContent,
      category: baseMemo.category,
      priority: baseMemo.priority,
      tags: Array.from(new Set(selectedMemos.flatMap((memo) => memo.tags))),
      folder: baseMemo.folder,
      targetDate: baseMemo.targetDate,
      planner: baseMemo.planner,
    },
    userId
  );

  for (const memo of localMemos) {
    if (memo.planner?.sourceNoteId && ids.includes(memo.planner.sourceNoteId)) {
      await updateMemo(memo.id, { planner: { ...memo.planner, sourceNoteId: newMemo.id } }, userId);
    }
  }

  for (const id of ids) {
    if (id !== newMemo.id) {
      await deleteMemo(id, userId);
    }
  }
}

export async function toggleMemoCompletion(id: string, userId?: string): Promise<void> {
  const memo = getLocalMemos().find((localMemo) => localMemo.id === id);
  if (memo) {
    await updateMemo(id, { completed: !memo.completed }, userId);
  }
}
