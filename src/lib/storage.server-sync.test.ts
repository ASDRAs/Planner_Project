import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_DELETED_MEMO_STORAGE_KEY, LOCAL_MEMO_STORAGE_KEY } from './constants';
import type { Memo } from './storage';

const {
  deleteEqMock,
  fromMock,
  remoteMemos,
  selectOrderMock,
  upsertMock,
} = vi.hoisted(() => {
  const remoteMemos: { value: Memo[] } = { value: [] };
  const upsertMock = vi.fn().mockResolvedValue({ error: null });
  const selectOrderMock = vi.fn().mockImplementation(() => Promise.resolve({
    data: remoteMemos.value,
    error: null,
  }));
  const selectEqMock = vi.fn().mockReturnValue({ order: selectOrderMock });
  const selectMock = vi.fn().mockReturnValue({ eq: selectEqMock });
  const deleteEqMock = vi.fn().mockResolvedValue({ error: null });
  const deleteInMock = vi.fn().mockReturnValue({ eq: deleteEqMock });
  const deleteMock = vi.fn().mockReturnValue({ in: deleteInMock });
  const fromMock = vi.fn().mockImplementation(() => ({
    delete: deleteMock,
    select: selectMock,
    upsert: upsertMock,
  }));

  return {
    deleteEqMock,
    deleteInMock,
    deleteMock,
    fromMock,
    remoteMemos,
    selectEqMock,
    selectMock,
    selectOrderMock,
    upsertMock,
  };
});

vi.mock('./supabase', () => ({
  supabase: {
    from: fromMock,
  },
}));

import { deleteMemo, getLocalMemos, importMemosFromJson, mergeMemos, saveMemo, saveMemoBatch, saveMemos, syncMemos, undoMemoBatch, updateMemo } from './storage';

function createMemo(overrides: Partial<Memo>): Memo {
  return {
    id: 'memo-1',
    content: 'base',
    category: 'TODO',
    priority: 'Medium',
    tags: [],
    createdAt: 1000,
    updatedAt: 1000,
    targetDate: '2026-04-30',
    completed: false,
    order: 1,
    ...overrides,
  };
}

describe('storage server sync calls', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    remoteMemos.value = [];
    upsertMock.mockResolvedValue({ error: null });
    deleteEqMock.mockResolvedValue({ error: null });
    selectOrderMock.mockImplementation(() => Promise.resolve({
      data: remoteMemos.value,
      error: null,
    }));
  });

  it('upserts a memo with sync metadata when saving with userId', async () => {
    await saveMemo(
      {
        content: 'server-upsert-check',
        category: 'TODO',
        priority: 'High',
        tags: [],
      },
      'user-1'
    );

    expect(fromMock).toHaveBeenCalledWith('memos');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(upsertMock.mock.calls[0][0][0]).toMatchObject({
      content: 'server-upsert-check',
      deletedAt: null,
      folder: null,
      userId: 'user-1',
    });
    expect(upsertMock.mock.calls[0][0][0].updatedAt).toEqual(expect.any(Number));
    expect(upsertMock.mock.calls[0][0][0].syncStatus).toBeUndefined();
    expect(getLocalMemos()[0].syncStatus).toBe('synced');
  });

  it('upserts the full local memo when updating with userId', async () => {
    const memo = await saveMemo({ content: 'before', category: 'TODO', priority: 'Medium', tags: [] });

    vi.clearAllMocks();
    await updateMemo(memo.id, { completed: true }, 'user-1');

    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(upsertMock.mock.calls[0][0][0]).toMatchObject({
      id: memo.id,
      completed: true,
      userId: 'user-1',
    });
  });

  it('keeps every date pending locally when a batch upload fails', async () => {
    upsertMock.mockResolvedValueOnce({ error: new Error('offline') });
    const dates = ['2026-12-21', '2026-12-22', '2026-12-23'];
    const memos = await saveMemos(
      dates.map((targetDate) => ({ content: '수업', category: 'TODO', targetDate })),
      'user-1',
    );

    expect(upsertMock).toHaveBeenCalledExactlyOnceWith(memos.map(({ id, targetDate }) =>
      expect.objectContaining({ id, targetDate, userId: 'user-1' }),
    ));
    expect(getLocalMemos()).toMatchObject(dates.map((targetDate) => ({ targetDate, syncStatus: 'pending' })));
    expect(new Set(memos.map(({ id }) => id)).size).toBe(3);
  });

  it('restores a converted inbox item and syncs only the batch even with a stale remote copy', async () => {
    const unchanged = await saveMemo({ content: '수업' }, 'user-1');
    const original = await saveMemo({ content: '월화 수업', planner: { kind: 'inbox' } }, 'user-1');
    const batch = await saveMemoBatch([
      { content: '수업', category: 'TODO', targetDate: '2026-12-21' },
      { content: '수업', category: 'TODO', targetDate: '2026-12-22' },
    ], 'user-1', original.id);
    remoteMemos.value = [unchanged, ...batch.saved];
    upsertMock.mockResolvedValueOnce({ error: new Error('offline') });
    expect(await undoMemoBatch(batch, 'user-1')).toBe(true);
    expect(getLocalMemos()).toMatchObject([
      { id: unchanged.id }, { id: original.id, content: original.content, planner: { kind: 'inbox' } },
    ]);
    expect(await syncMemos('user-1')).toMatchObject({ ok: true, pushed: 2 });
    expect(upsertMock.mock.lastCall?.[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: original.id, deletedAt: null }),
      expect.objectContaining({ id: batch.saved[1].id, deletedAt: expect.any(Number) }),
    ]));
  });

  it('leaves the entire batch intact when an item was modified after saving', async () => {
    const batch = await saveMemoBatch([{ content: '첫 일정' }, { content: '다음 일정' }]);
    await updateMemo(batch.saved[0].id, { content: '수정한 일정' });
    expect(await undoMemoBatch(batch)).toBe(false);
    expect(getLocalMemos().map((memo) => memo.content)).toEqual(['수정한 일정', '다음 일정']);
  });

  it('sends the undo after an in-flight sync finishes its older write', async () => {
    const batch = await saveMemoBatch([{ content: '수업' }], 'user-1');
    upsertMock.mockClear();
    let finishSync!: (result: { error: null }) => void;
    upsertMock.mockImplementationOnce(() => new Promise((resolve) => { finishSync = resolve; }));
    const sync = syncMemos('user-1');
    await vi.waitFor(() => expect(upsertMock).toHaveBeenCalledTimes(1));
    const undo = undoMemoBatch(batch, 'user-1');
    expect(getLocalMemos()).toHaveLength(0);
    expect(upsertMock).toHaveBeenCalledTimes(1);
    finishSync({ error: null });
    await sync;
    expect(await undo).toBe(true);
    expect(upsertMock.mock.lastCall?.[0][0]).toMatchObject({ id: batch.saved[0].id, deletedAt: expect.any(Number) });
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('round-trips planner fields through existing columns without changing the user tags', async () => {
    const appointment = await saveMemo({
      category: 'TODO', targetDate: '2026-12-21', tags: ['수업', '::planner/v2::user'],
      planner: { kind: 'appointment', dateRole: 'scheduled', time: '13:30', sourceNoteId: 'note-a' },
    }, 'user-1');
    const row = upsertMock.mock.calls[0][0][0];
    expect(row).not.toHaveProperty('planner');
    expect(row.tags).toHaveLength(3);
    localStorage.clear();
    remoteMemos.value = [row];
    await syncMemos('user-1');
    expect(getLocalMemos()).toMatchObject([{ id: appointment.id, tags: appointment.tags, planner: appointment.planner }]);
  });

  it('preserves a new batch saved while a previous cloud push is in flight', async () => {
    await saveMemo({ content: '먼저 등록된 메모' });
    let completePush!: () => void;
    upsertMock.mockImplementationOnce(() => new Promise<{ error: null }>((resolve) => {
      completePush = () => resolve({ error: null });
    }));
    const sync = syncMemos('user-1');
    await vi.waitFor(() => expect(upsertMock).toHaveBeenCalledOnce());
    const dates = ['2026-12-21', '2026-12-22', '2026-12-23'];
    const batch = await saveMemos(dates.map((targetDate) => ({ content: '수업', targetDate })));
    completePush();
    await sync;
    expect(getLocalMemos().map((memo) => memo.id)).toEqual(expect.arrayContaining(batch.map((item) => item.id)));
    expect(getLocalMemos()).toHaveLength(4);
  });

  it('does not overwrite a remote-only newer memo with a backup that has no timestamps', async () => {
    remoteMemos.value = [createMemo({ content: '클라우드 기존 내용', userId: 'user-1' })];
    const backup = JSON.stringify([{ id: 'memo-1', content: '날짜 없는 백업 내용' }]);
    expect(await importMemosFromJson(backup, 'user-1')).toBe(true);
    expect(upsertMock).not.toHaveBeenCalled();
    expect(getLocalMemos()).toMatchObject([{ id: 'memo-1', content: '클라우드 기존 내용' }]);
  });

  it('soft-deletes memos by upserting a deletedAt tombstone with userId', async () => {
    const memo = await saveMemo({ content: 'to-delete', category: 'THOUGHT', priority: 'Low', tags: [] });

    vi.clearAllMocks();
    await deleteMemo(memo.id, 'user-1');

    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(upsertMock.mock.calls[0][0][0]).toMatchObject({
      id: memo.id,
      userId: 'user-1',
    });
    expect(upsertMock.mock.calls[0][0][0].deletedAt).toEqual(expect.any(Number));
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('upserts the merged memo and tombstones selected memos during merge with userId', async () => {
    const a = await saveMemo({ content: 'a', category: 'TODO', priority: 'Medium', tags: [] });
    const b = await saveMemo({ content: 'b', category: 'TODO', priority: 'Medium', tags: [] });
    const c = await saveMemo({ content: 'c', category: 'TODO', priority: 'Medium', tags: [] });

    vi.clearAllMocks();
    await mergeMemos([a.id, b.id, c.id], 'user-1');

    expect(upsertMock).toHaveBeenCalledTimes(4);
    expect(upsertMock.mock.calls[0][0][0].content).toBe('a\n---\nb\n---\nc');
    expect(upsertMock.mock.calls.slice(1).every((call) => typeof call[0][0].deletedAt === 'number')).toBe(true);
  });

  it('pushes a newer local pending memo instead of overwriting it with an older remote snapshot', async () => {
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([
      createMemo({
        content: 'local newer',
        updatedAt: 3000,
        syncStatus: 'pending',
      }),
    ]));
    remoteMemos.value = [
      createMemo({
        content: 'remote older',
        updatedAt: 2000,
        userId: 'user-1',
      }),
    ];

    const result = await syncMemos('user-1');

    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(1);
    expect(upsertMock.mock.calls[0][0][0]).toMatchObject({
      id: 'memo-1',
      content: 'local newer',
      updatedAt: 3000,
    });
    expect(getLocalMemos()[0]).toMatchObject({
      content: 'local newer',
      syncStatus: 'synced',
    });
  });

  it('pulls a newer remote memo when remote updatedAt is later than local updatedAt', async () => {
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([
      createMemo({
        content: 'local older',
        updatedAt: 2000,
        syncStatus: 'synced',
      }),
    ]));
    remoteMemos.value = [
      createMemo({
        content: 'remote newer',
        updatedAt: 3000,
        userId: 'user-1',
      }),
    ];

    const result = await syncMemos('user-1');

    expect(result.ok).toBe(true);
    expect(result.pulled).toBe(1);
    expect(upsertMock).not.toHaveBeenCalled();
    expect(getLocalMemos()[0]).toMatchObject({
      content: 'remote newer',
      syncStatus: 'synced',
    });
  });

  it('keeps a newer local delete tombstone and pushes it to remote', async () => {
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([
      createMemo({
        content: 'deleted locally',
        updatedAt: 4000,
        deletedAt: 4000,
        syncStatus: 'pending',
      }),
    ]));
    remoteMemos.value = [
      createMemo({
        content: 'remote active',
        updatedAt: 3000,
        userId: 'user-1',
      }),
    ];

    const result = await syncMemos('user-1');

    expect(result.ok).toBe(true);
    expect(result.pushed).toBe(1);
    expect(upsertMock.mock.calls[0][0][0]).toMatchObject({
      id: 'memo-1',
      deletedAt: 4000,
      updatedAt: 4000,
    });
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('pulls a newer remote delete tombstone and hides the local memo', async () => {
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([
      createMemo({
        content: 'local active',
        updatedAt: 3000,
        syncStatus: 'synced',
      }),
    ]));
    remoteMemos.value = [
      createMemo({
        content: 'deleted remotely',
        updatedAt: 4000,
        deletedAt: 4000,
        userId: 'user-1',
      }),
    ];

    const result = await syncMemos('user-1');

    expect(result.ok).toBe(true);
    expect(result.pulled).toBe(0);
    expect(upsertMock).not.toHaveBeenCalled();
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('does not resurrect legacy pending deletes during sync', async () => {
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([
      createMemo({
        content: 'deleted through legacy queue',
        updatedAt: 3000,
        syncStatus: 'pending',
      }),
    ]));
    localStorage.setItem(LOCAL_DELETED_MEMO_STORAGE_KEY, JSON.stringify(['memo-1']));
    remoteMemos.value = [];

    const result = await syncMemos('user-1');

    expect(result.ok).toBe(true);
    expect(deleteEqMock).toHaveBeenCalledTimes(1);
    expect(upsertMock).not.toHaveBeenCalled();
    expect(getLocalMemos()).toHaveLength(0);
    expect(localStorage.getItem(LOCAL_DELETED_MEMO_STORAGE_KEY)).toBe('[]');
  });
});
