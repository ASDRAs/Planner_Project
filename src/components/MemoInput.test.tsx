import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MemoInput from './MemoInput';
import * as classifier from '@/lib/classifier';

// Mock the classifier module
vi.mock('@/lib/classifier', () => ({
  classifyMemo: vi.fn(async (input: string) => ({
    category: 'STUDY',
    priority: 'Medium',
    tags: ['네트워크'],
    targetDates: ['2026-03-10'],
    cleanContent: input,
    rawInput: input,
  }))
}));

describe('MemoInput Component', () => {
  it('사용자가 텍스트를 입력하면 STUDY 뱃지가 나타나야 함', async () => {
    render(<MemoInput />);
    
    const textarea = screen.getByPlaceholderText(/폴더명/i);
    fireEvent.change(textarea, { target: { value: 'STP : 네트워크 간섭 방지' } });
    
    // Wait for the classifier to be called and UI to update
    await waitFor(() => {
      expect(screen.getByText('STUDY')).toBeInTheDocument();
    });
    
    expect(screen.getByText(/네트워크/)).toBeInTheDocument();
  });

  it('우선순위가 High일 경우 특별한 표시가 되어야 함', async () => {
    (classifier.classifyMemo as import('vitest').Mock).mockResolvedValueOnce({
      category: 'TODO',
      priority: 'High',
      tags: [],
      targetDates: ['2026-03-11'],
      cleanContent: '시험 공부하기',
      rawInput: '내일 시험 공부하기',
    });

    render(<MemoInput />);
    
    const textarea = screen.getByPlaceholderText(/폴더명/i);
    fireEvent.change(textarea, { target: { value: '내일 시험 공부하기' } });

    await waitFor(() => {
      expect(screen.getByText('High Priority')).toBeInTheDocument();
    });
  });

  it('저장 버튼을 클릭하면 입력 필드가 초기화되어야 함', async () => {
    const onSave = vi.fn();
    render(<MemoInput onSave={onSave} />);
    
    const textarea = screen.getByPlaceholderText(/폴더명/i);
    fireEvent.change(textarea, { target: { value: '저장할 메모' } });

    await waitFor(() => {
      expect(screen.getByText(/Deploy/i)).toBeInTheDocument();
    });

    const saveButton = screen.getByText(/Deploy/i);
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(textarea).toHaveValue('');
    });
    expect(onSave).toHaveBeenCalled();
  });

  it('입력이 바뀌면 이전 분류 결과를 저장 후보에서 제거해야 함', async () => {
    render(<MemoInput onSave={vi.fn()} />);

    const textarea = screen.getByPlaceholderText(/폴더명/i);
    fireEvent.change(textarea, { target: { value: '첫 번째 메모' } });

    await waitFor(() => {
      expect(screen.getByText(/Deploy/i)).toBeInTheDocument();
    });

    fireEvent.change(textarea, { target: { value: '수정된 메모' } });

    expect(screen.queryByText(/Deploy/i)).not.toBeInTheDocument();
  });
});
