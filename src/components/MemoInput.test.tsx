import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import MemoInput from './MemoInput';
import { getLocalMemos, saveMemo } from '@/lib/storage';
import * as capture from '@/lib/memo/capture';

describe('공통 입력창', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.setSystemTime(new Date(2026, 11, 16, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function enter(text: string) {
    fireEvent.change(screen.getByRole('textbox', { name: '한 줄 입력' }), { target: { value: text } });
  }

  it('요일 세 개를 보여주고 수정한 세 날짜에 일정을 저장한다', async () => {
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    enter('다음주 월화수 수업');
    expect(screen.getByLabelText('날짜 1')).toHaveValue('2026-12-21');
    expect(screen.getByLabelText('날짜 2')).toHaveValue('2026-12-22');
    expect(screen.getByLabelText('날짜 3')).toHaveValue('2026-12-23');
    fireEvent.change(screen.getByLabelText('날짜 3'), { target: { value: '2026-12-24' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 3건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('week', '2026-12-21'));
    expect(getLocalMemos()).toMatchObject(['2026-12-21', '2026-12-22', '2026-12-24'].map((targetDate) => ({
      content: '수업', targetDate, planner: { kind: 'appointment', dateRole: 'scheduled' },
    })));
  });

  it('LLM 제안이 끝나기 전에도 원문을 인박스에 저장한다', async () => {
    const suggest = vi.spyOn(capture, 'suggestCapture').mockImplementation(() => new Promise(() => {}));
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    enter('이건 뭘까');
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '인박스에 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('inbox', undefined));
    expect(getLocalMemos()).toMatchObject([{ content: '이건 뭘까', planner: { kind: 'inbox' } }]);
  });

  it('인박스를 정리할 때 첫 항목의 ID를 보존한다', async () => {
    const inbox = await saveMemo({ content: '다음주 월화수 수업', planner: { kind: 'inbox' } });
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} seed={{ inbox }} />);
    fireEvent.click(screen.getByRole('button', { name: '일정 3건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const items = getLocalMemos();
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ id: inbox.id, planner: { kind: 'appointment' } });
  });

  it('노트에서 만든 할 일에 원문 ID와 폴더를 보존한다', async () => {
    const note = await saveMemo({ content: '참고 자료', folder: '수업', planner: { kind: 'note' } });
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} seed={{ note }} />);
    fireEvent.click(screen.getByRole('button', { name: '할 일 1건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('today', undefined));
    expect(getLocalMemos()).toMatchObject([
      { id: note.id, content: '참고 자료', planner: { kind: 'note' } },
      { content: '참고 자료', folder: '수업', planner: { kind: 'task', sourceNoteId: note.id } },
    ]);
  });

  it('첫 화면에서 자동 분류한 일정을 저장하면 입력을 비운다', async () => {
    const onSave = vi.fn();
    render(<MemoInput inline onSave={onSave} />);
    const input = screen.getByRole('textbox', { name: '한 줄로 추가' });
    fireEvent.change(input, { target: { value: '오늘 오전 10시 수업' } });
    expect(screen.getByRole('button', { name: '일정', exact: true })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '일정 1건 저장' }));
    await waitFor(() => expect(input).toHaveValue(''));
    expect(getLocalMemos()).toMatchObject([{ content: '수업', planner: { kind: 'appointment', time: '10:00' } }]);
  });
});
