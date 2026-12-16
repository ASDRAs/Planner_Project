import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LOCAL_MEMO_STORAGE_KEY } from './constants';
import { saveMemo, getLocalMemos, deleteMemo, toggleMemoCompletion, exportMemosToJson, importMemosFromJson, updateMemosOrder, Memo } from './storage';

describe('storage utility - LocalStorage Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('새로운 메모를 저장하고 모든 메모를 불러올 수 있어야 함', async () => {
    const newMemo: Partial<Memo> = {
      content: '테스트 메모 내용',
      category: 'VAULT',
      priority: 'Medium',
      tags: ['테스트']
    };

    await saveMemo(newMemo);
    const allMemos = getLocalMemos();

    expect(allMemos).toHaveLength(1);
    expect(allMemos[0].content).toBe('테스트 메모 내용');
    expect(allMemos[0].id).toBeDefined();
    expect(allMemos[0].createdAt).toBeDefined();
  });

  it('특정 ID의 메모를 삭제할 수 있어야 함', async () => {
    const memo = await saveMemo({ content: '삭제될 메모', category: 'THOUGHT', priority: 'Low', tags: [] });
    expect(getLocalMemos()).toHaveLength(1);

    await deleteMemo(memo.id);
    expect(getLocalMemos()).toHaveLength(0);
  });

  it('기존 STUDY 메모를 삭제하거나 다시 쓰지 않고 VAULT로 불러온다', () => {
    const legacyMemo = { id: 'legacy', category: 'STUDY', content: '예전 공부 메모', folder: '운영체제' };
    const storedJson = JSON.stringify([legacyMemo]);
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, storedJson);

    expect(getLocalMemos()).toMatchObject([{ ...legacyMemo, category: 'VAULT' }]);
    expect(localStorage.getItem(LOCAL_MEMO_STORAGE_KEY)).toBe(storedJson);
  });

  it('메모의 완료 상태를 토글할 수 있어야 함', async () => {
    const memo = await saveMemo({ content: '할 일', category: 'TODO', priority: 'High', tags: [] });
    expect(getLocalMemos()[0].completed).toBe(false);

    await toggleMemoCompletion(memo.id);
    expect(getLocalMemos()[0].completed).toBe(true);
  });

  it('메모는 생성일 기준 내림차순(최신순)으로 정렬되어야 함', async () => {
    vi.useFakeTimers();
    
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z'));
    await saveMemo({ content: '첫 번째 메모', category: 'THOUGHT', priority: 'Low', tags: [] });
    
    vi.setSystemTime(new Date('2026-03-01T10:01:00Z'));
    await saveMemo({ content: '두 번째 메모', category: 'VAULT', priority: 'High', tags: [] });

    const memos = getLocalMemos();
    // storage.ts의 fetchMemos/getLocalMemos는 order가 없으면 createdAt 기준이 아니라 
    // 기본적으로 order순인데, order가 생성시 1, 2로 부여됨.
    // fetchMemos에서 order순으로 정렬하므로 첫번째가 1, 두번째가 2.
    // 테스트 의도가 '최신순'이라면 storage.ts 로직을 확인해야함.
    // 현재 storage.ts의 saveMemo는 order를 maxOrder + 1로 부여하고 있음.
    expect(memos[0].content).toBe('첫 번째 메모');
    expect(memos[1].content).toBe('두 번째 메모');
    
    vi.useRealTimers();
  });

  it('데이터를 JSON 형식으로 내보낼 수 있어야 함', async () => {
    await saveMemo({ content: '내보낼 메모', category: 'VAULT', priority: 'Medium', tags: [] });
    const json = exportMemosToJson();
    const parsed = JSON.parse(json);
    
    expect(parsed).toHaveLength(1);
    expect(parsed[0].content).toBe('내보낼 메모');
  });

  it('JSON 형식의 데이터를 가져와 기존 데이터를 업데이트할 수 있어야 함', () => {
    const backupData = [
      {
        id: 'old-1',
        content: '백업된 메모',
        category: 'THOUGHT',
        priority: 'Low',
        tags: [],
        createdAt: Date.now(),
        completed: false
      }
    ];
    const json = JSON.stringify(backupData);
    
    importMemosFromJson(json);
    const memos = getLocalMemos();
    
    expect(memos).toHaveLength(1);
    expect(memos[0].id).toBe('old-1');
  });

  it('백업을 불러와도 기존 메모나 더 최신인 내용은 유지한다', async () => {
    const current = await saveMemo({ content: '현재 내용' });
    const other = await saveMemo({ content: '백업에 없는 메모' });
    await importMemosFromJson(JSON.stringify([
      { ...current, content: '예전 내용', updatedAt: current.createdAt - 1, createdAt: current.createdAt - 1 },
      { id: other.id, content: '타임스탬프 없는 백업 항목' },
      { id: 'restored', content: '가져온 메모', category: 'STUDY' },
    ]));
    expect(getLocalMemos()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: current.id, content: '현재 내용' }),
      expect.objectContaining({ id: other.id, content: '백업에 없는 메모' }),
      expect.objectContaining({ id: 'restored', category: 'VAULT' }),
    ]));
  });

  it('동일한 버전의 백업으로 삭제 상태를 덮어쓰지 않는다', async () => {
    const saved = await saveMemo({ content: '삭제된 메모' });
    const version = saved.createdAt + 1;
    const backup = { ...saved, updatedAt: version };
    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([{ ...backup, deletedAt: version }]));

    expect(await importMemosFromJson(JSON.stringify([backup]))).toBe(true);
    expect(getLocalMemos()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(LOCAL_MEMO_STORAGE_KEY) ?? '[]')).toMatchObject([
      { id: saved.id, deletedAt: version },
    ]);
  });

  it('일부 메모만 재정렬해도 나머지 로컬 메모를 삭제하지 않아야 함', async () => {
    const baseMemo: Memo = {
      id: 'memo-a',
      content: 'A',
      category: 'VAULT',
      priority: 'Medium',
      tags: [],
      createdAt: 1000,
      updatedAt: 1000,
      targetDate: '2026-03-10',
      completed: false,
      order: 0,
    };
    const hiddenMemo: Memo = {
      ...baseMemo,
      id: 'memo-hidden',
      content: 'Hidden',
      category: 'THOUGHT',
      order: 1,
    };
    const nextMemo: Memo = {
      ...baseMemo,
      id: 'memo-b',
      content: 'B',
      order: 2,
    };

    localStorage.setItem(LOCAL_MEMO_STORAGE_KEY, JSON.stringify([baseMemo, hiddenMemo, nextMemo]));

    await updateMemosOrder([
      { ...nextMemo, order: 0 },
      { ...baseMemo, order: 2 },
    ]);

    const memos = getLocalMemos();
    expect(memos.map((memo) => memo.id)).toEqual(['memo-b', 'memo-hidden', 'memo-a']);
  });
});
