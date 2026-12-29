import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_DELETED_MEMO_STORAGE_KEY, LOCAL_MEMO_STORAGE_KEY } from './constants';
import type { Memo } from './storage';

const {
  deleteAbortMock,
  deleteEqMock,
  fromMock,
  remoteMemos,
  rpcMock,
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
  const rpcMock = vi.fn();
  const deleteAbortMock = vi.fn().mockResolvedValue({ error: null });
  const deleteEqMock = vi.fn().mockReturnValue({ abortSignal: deleteAbortMock });
  const deleteInMock = vi.fn().mockReturnValue({ eq: deleteEqMock });
  const deleteMock = vi.fn().mockReturnValue({ in: deleteInMock });
  const fromMock = vi.fn().mockImplementation(() => ({
    delete: deleteMock,
    select: selectMock,
    upsert: upsertMock,
  }));

  return {
    deleteAbortMock,
    deleteEqMock,
    deleteInMock,
    deleteMock,
    fromMock,
    remoteMemos,
    rpcMock,
    selectEqMock,
    selectMock,
    selectOrderMock,
    upsertMock,
  };
});

vi.mock('./supabase', () => ({
  supabase: {
    from: fromMock,
    rpc: rpcMock,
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
    rpcMock.mockReturnValue({
      abortSignal: vi.fn().mockResolvedValue({ data: { status: 'conflict', rows: [] }, error: null }),
    });
    deleteAbortMock.mockResolvedValue({ error: null });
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

  it('restores a converted inbox item and only removes batch items after cloud confirmation', async () => {
    const unchanged = await saveMemo({ content: '수업' }, 'user-1');
    const original = await saveMemo({ content: '월화 수업', planner: { kind: 'inbox' } }, 'user-1');
    const originalRow = upsertMock.mock.lastCall?.[0][0];
    const batch = await saveMemoBatch([
      { content: '수업', category: 'TODO', targetDate: '2026-12-21' },
      { content: '수업', category: 'TODO', targetDate: '2026-12-22' },
    ], 'user-1', original.id);
    const undoVersion = Math.max(...batch.saved.map((memo) => memo.updatedAt!)) + 1;
    const secondRow = upsertMock.mock.lastCall?.[0][1];
    rpcMock.mockReturnValueOnce({
      abortSignal: vi.fn().mockResolvedValue({
        data: {
          status: 'undone',
          rows: [
            { ...originalRow, updatedAt: undoVersion },
            { ...secondRow, updatedAt: undoVersion, deletedAt: undoVersion },
          ],
        },
        error: null,
      }),
    });
    upsertMock.mockClear();
    expect(await undoMemoBatch(batch, 'user-1')).toBe(true);
    expect(getLocalMemos()).toMatchObject([
      { id: unchanged.id }, { id: original.id, content: original.content, planner: { kind: 'inbox' } },
    ]);
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith('undo_memo_batch', {
      expected_rows: batch.saved.map(({ id, content, updatedAt }) =>
        expect.objectContaining({ id, content, updatedAt, deletedAt: null, userId: 'user-1' })),
      original_inbox: expect.objectContaining({ id: original.id, content: original.content }),
    });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('keeps the whole batch and adopts a remote edit even when the other device has an older clock', async () => {
    const batch = await saveMemoBatch([{ content: '수업' }, { content: '스터디' }], 'user-1');
    const [first, second] = upsertMock.mock.lastCall?.[0];
    remoteMemos.value = [{ ...first, content: '다른 기기에서 수정한 수업', updatedAt: first.updatedAt - 10_000 }, second];
    rpcMock.mockReturnValueOnce({
      abortSignal: vi.fn().mockResolvedValue({ data: { status: 'conflict', rows: remoteMemos.value }, error: null }),
    });
    upsertMock.mockClear();
    expect(await undoMemoBatch(batch, 'user-1')).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(getLocalMemos()).toMatchObject([
      { id: first.id, content: '다른 기기에서 수정한 수업', syncStatus: 'synced' },
      { id: second.id, content: '스터디', syncStatus: 'synced' },
    ]);
    await expect(syncMemos('user-1')).resolves.toMatchObject({ ok: true, pushed: 0 });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('keeps saved items when undo cannot reach the cloud and queues no tombstones', async () => {
    const batch = await saveMemoBatch([{ content: '수업' }], 'user-1');
    upsertMock.mockClear();
    rpcMock.mockReturnValueOnce({
      abortSignal: vi.fn().mockResolvedValue({ data: null, error: new Error('offline') }),
    });
    await expect(undoMemoBatch(batch, 'user-1')).rejects.toThrow('offline');
    expect(getLocalMemos()).toMatchObject([{ id: batch.saved[0].id, syncStatus: 'synced' }]);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('defers undo for an unconfirmed conversion without replacing any of its pending entries', async () => {
    const original = await saveMemo({ content: '월화 수업', planner: { kind: 'inbox' } }, 'user-1');
    upsertMock.mockResolvedValueOnce({ error: new Error('offline') });
    const batch = await saveMemoBatch([{ content: '수업' }, { content: '수업' }], 'user-1', original.id);
    upsertMock.mockClear();

    expect(await undoMemoBatch(batch, 'user-1')).toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
    expect(getLocalMemos()).toMatchObject(batch.saved.map(({ id, content }) => ({ id, content, syncStatus: 'pending' })));
  });

  it('leaves the entire batch intact when an item was modified after saving', async () => {
    const batch = await saveMemoBatch([{ content: '첫 일정' }, { content: '다음 일정' }]);
    await updateMemo(batch.saved[0].id, { content: '수정한 일정' });
    expect(await undoMemoBatch(batch)).toBe(false);
    expect(getLocalMemos().map((memo) => memo.content)).toEqual(['수정한 일정', '다음 일정']);
  });

  it('sends the undo after an in-flight sync finishes its older write', async () => {
    const batch = await saveMemoBatch([{ content: '수업' }], 'user-1');
    const savedRow = upsertMock.mock.lastCall?.[0][0];
    upsertMock.mockClear();
    let finishSync!: (result: { error: null }) => void;
    upsertMock.mockImplementationOnce(() => new Promise((resolve) => { finishSync = resolve; }));
    const sync = syncMemos('user-1');
    await vi.waitFor(() => expect(upsertMock).toHaveBeenCalledTimes(1));
    const undoVersion = batch.saved[0].updatedAt! + 1;
    rpcMock.mockReturnValueOnce({
      abortSignal: vi.fn().mockResolvedValue({
        data: { status: 'undone', rows: [{ ...savedRow, updatedAt: undoVersion, deletedAt: undoVersion }] },
        error: null,
      }),
    });
    const undo = undoMemoBatch(batch, 'user-1');
    const memoCountWhileWaiting = getLocalMemos().length;
    const rpcCallsWhileWaiting = rpcMock.mock.calls.length;
    finishSync({ error: null });
    await sync;
    expect(memoCountWhileWaiting).toBe(1);
    expect(rpcCallsWhileWaiting).toBe(0);
    expect(await undo).toBe(true);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('does not let a new sync read the cloud between sending undo and applying its reply', async () => {
    const batch = await saveMemoBatch([{ content: '수업' }], 'user-1');
    const savedRow = upsertMock.mock.lastCall?.[0][0];
    const undoVersion = batch.saved[0].updatedAt! + 1;
    let finishUndo!: (result: { data: object; error: null }) => void;
    rpcMock.mockReturnValueOnce({
      abortSignal: vi.fn().mockImplementation(() => new Promise((resolve) => { finishUndo = resolve; })),
    });
    const undo = undoMemoBatch(batch, 'user-1');
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    const sync = syncMemos('user-1');
    const selectsBeforeUndo = selectOrderMock.mock.calls.length;
    expect(getLocalMemos()).toHaveLength(1);
    remoteMemos.value = [{ ...savedRow, updatedAt: undoVersion, deletedAt: undoVersion }];
    finishUndo({ data: { status: 'undone', rows: remoteMemos.value }, error: null });
    expect(await undo).toBe(true);
    expect(await sync).toMatchObject({ ok: true, pushed: 0 });
    expect(selectsBeforeUndo).toBe(0);
    expect(upsertMock).toHaveBeenCalledTimes(1);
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

  it('uploads the imported entries in a fresh pass after an older in-flight sync', async () => {
    const before = await saveMemo({ content: '기존 메모' });
    let finishFirstPush!: (result: { error: null }) => void;
    upsertMock.mockImplementationOnce(() => new Promise((resolve) => { finishFirstPush = resolve; }));
    const oldSync = syncMemos('user-1');
    await vi.waitFor(() => expect(upsertMock).toHaveBeenCalledTimes(1));
    const imported = createMemo({ content: '가져온 메모', id: 'imported' });
    const importing = importMemosFromJson(JSON.stringify([imported]), 'user-1');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    remoteMemos.value = [{ ...before, userId: 'user-1' }];
    finishFirstPush({ error: null });
    await oldSync;
    await expect(importing).resolves.toBe(true);
    expect(upsertMock).toHaveBeenCalledTimes(2);
    expect(upsertMock.mock.lastCall?.[0]).toEqual([expect.objectContaining({ id: 'imported' })]);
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

  it('bounds legacy delete requests and retains their IDs for the next sync', async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(LOCAL_DELETED_MEMO_STORAGE_KEY, JSON.stringify(['memo-1']));
      deleteAbortMock.mockImplementationOnce(() => new Promise(() => {}));
      const stalledSync = syncMemos('user-1', 100);
      await vi.advanceTimersByTimeAsync(100);
      expect(await stalledSync).toMatchObject({ ok: false });
      expect(deleteAbortMock.mock.calls[0][0].aborted).toBe(true);
      expect(localStorage.getItem(LOCAL_DELETED_MEMO_STORAGE_KEY)).toBe('["memo-1"]');
      expect(await syncMemos('user-1')).toMatchObject({ ok: true });
      expect(localStorage.getItem(LOCAL_DELETED_MEMO_STORAGE_KEY)).toBe('[]');
    } finally {
      vi.useRealTimers();
    }
  });
});
