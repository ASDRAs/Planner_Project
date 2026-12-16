import { describe, expect, it } from 'vitest';
import { captureMemos, previewCapture } from './capture';

const now = new Date(2026, 11, 16, 12);

describe('planner capture', () => {
  it('groups a multi-day appointment while keeping each date editable', () => {
    const draft = previewCapture('다음주 월화수 오후 2시 수업', now);
    expect(draft).toMatchObject({ kind: 'appointment', title: '수업', time: '14:00' });
    const memos = captureMemos(draft);
    expect(memos.map(({ targetDate }) => targetDate)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    expect(memos[0].planner?.batchId).toBeTruthy();
    expect(new Set(memos.map(({ planner }) => planner?.batchId)).size).toBe(1);
  });

  it('separates a deadline from a historical record date', () => {
    expect(previewCapture('금요일까지 수업 자료 만들기', now)).toMatchObject({
      kind: 'task', dates: ['2026-12-18'], dateRole: 'deadline', title: '수업 자료 만들기',
    });
    expect(previewCapture('12/15 수업 회의록', now)).toMatchObject({
      kind: 'note', dates: ['2026-12-15'], dateRole: 'record', title: '수업 회의록',
    });
  });

  it('leaves ambiguity to the inbox and keeps undated tasks undated', () => {
    expect(previewCapture('이건 뭘까', now).kind).toBeNull();
    const [task] = captureMemos(previewCapture('실험 자료 준비', now));
    expect(task.targetDate).toBeUndefined();
    expect(task.planner?.dateRole).toBeUndefined();
  });
});
