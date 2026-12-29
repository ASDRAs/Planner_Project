import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import MemoInput from './MemoInput';
import { getLocalMemos, saveMemo } from '@/lib/storage';
import * as capture from '@/lib/memo/capture';
import * as llm from '@/lib/memo/classify/llm';

describe('공통 입력창', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.setSystemTime(new Date(2026, 11, 16, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('week', '2026-12-21', { saved: getLocalMemos(), originalInbox: undefined }));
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
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('inbox', undefined, expect.objectContaining({ saved: expect.any(Array) })));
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
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('today', undefined, expect.objectContaining({ saved: expect.any(Array) })));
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
    expect(screen.getByRole('button', { name: '일정' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '일정 1건 저장' }));
    await waitFor(() => expect(input).toHaveValue(''));
    expect(getLocalMemos()).toMatchObject([{ content: '수업', planner: { kind: 'appointment', time: '10:00' } }]);
  });

  it('규칙으로 알아본 일정도 AI 날짜와 시간으로 업데이트하고 확인 후 저장한다', async () => {
    vi.spyOn(llm, 'isLLMClassifierConfigured').mockReturnValue(true);
    const classify = vi.spyOn(llm, 'classifyWithLLM').mockResolvedValue({
      category: 'TODO', priority: 'Medium', tags: [], cleanContent: '디자인 회의', plannerKind: 'appointment',
      capture: { dates: ['2026-12-22', '2026-12-24'], time: '17:45', dateRole: 'scheduled' },
    });
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    enter('다음주 화목 오후 6시 퇴근 15분 전 디자인 회의');
    expect(screen.getByRole('status')).toHaveTextContent('AI');
    expect(screen.getByRole('button', { name: '일정 2건 저장' })).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('시간')).toHaveValue('17:45'), { timeout: 2000 });
    expect(classify).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '일정 2건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('week', '2026-12-22', expect.objectContaining({ saved: expect.any(Array) })));
    expect(getLocalMemos()).toMatchObject(['2026-12-22', '2026-12-24'].map((targetDate) => ({
      content: '디자인 회의', targetDate, planner: { kind: 'appointment', time: '17:45' },
    })));
  });

  it('노트의 기존 태그 추천은 저장 전에 제거할 수 있고 사용자가 입력한 태그는 유지한다', async () => {
    vi.spyOn(llm, 'isLLMClassifierConfigured').mockReturnValue(true);
    vi.spyOn(llm, 'classifyWithLLM').mockResolvedValue({
      category: 'VAULT', priority: 'Medium', tags: ['개발', '회의'], cleanContent: '서비스 회의 메모', plannerKind: 'note',
      capture: { dates: [], time: '', dateRole: 'record' },
    });
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} existingNoteTags={['개발', '회의']} />);
    enter('서비스 회의 메모 #공유');
    fireEvent.click(await screen.findByRole('button', { name: '추천 태그 회의 제거' }));
    fireEvent.click(screen.getByRole('button', { name: '노트 1건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('notes', undefined, expect.objectContaining({ saved: expect.any(Array) })));
    expect(getLocalMemos()).toMatchObject([{ content: '서비스 회의 메모', tags: ['공유', '개발'] }]);
  });

  it('늦은 AI 응답이 직접 수정한 날짜를 덮어쓰지 않는다', async () => {
    vi.spyOn(llm, 'isLLMClassifierConfigured').mockReturnValue(true);
    let resolve: (result: Partial<capture.CaptureDraft>) => void = () => {};
    const response = new Promise<Partial<capture.CaptureDraft>>((finish) => { resolve = finish; });
    const suggest = vi.spyOn(capture, 'suggestCapture').mockReturnValue(response);
    render(<MemoInput onSave={vi.fn()} />);
    enter('내일 수업');
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('날짜 1'), { target: { value: '2026-12-20' } });
    await act(async () => { resolve({ dates: ['2026-12-19'] }); });
    expect(screen.getByLabelText('날짜 1')).toHaveValue('2026-12-20');
    expect(screen.getByRole('button', { name: '일정 1건 저장' })).toBeEnabled();
  });

  it('AI가 유형을 생략해도 기존 유형과 태그를 보존하고 AI 날짜를 적용한다', async () => {
    vi.spyOn(llm, 'isLLMClassifierConfigured').mockReturnValue(true);
    vi.spyOn(llm, 'classifyWithLLM').mockResolvedValue({
      category: 'TODO', priority: 'Medium', tags: [], cleanContent: '수업',
      capture: { dates: ['2026-12-20'], time: '14:00', dateRole: 'scheduled' },
    });
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    enter('내일 수업 #전공');
    await waitFor(() => expect(screen.getByLabelText('날짜 1')).toHaveValue('2026-12-20'));
    fireEvent.click(screen.getByRole('button', { name: '일정 1건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('week', '2026-12-20', expect.objectContaining({ saved: expect.any(Array) })));
    expect(getLocalMemos()).toMatchObject([{ tags: ['전공', '수업'], planner: { kind: 'appointment', time: '14:00' } }]);
  });

  it('AI 연결이 끝나지 않으면 제한 시간 뒤 기본 분류로 저장할 수 있다', async () => {
    vi.spyOn(llm, 'isLLMClassifierConfigured').mockReturnValue(true);
    const timeout = new AbortController();
    const createTimeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    const fetchMock = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    enter('내일 수업');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(createTimeout).toHaveBeenCalledWith(15_000);
    expect(screen.getByRole('button', { name: '일정 1건 저장' })).toBeDisabled();
    await act(async () => { timeout.abort(); });
    expect(screen.getByRole('status')).toHaveTextContent('기본 판별 결과');
    fireEvent.click(screen.getByRole('button', { name: '일정 1건 저장' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('week', '2026-12-17', expect.objectContaining({ saved: expect.any(Array) })));
  });
});
