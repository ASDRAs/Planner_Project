import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MemoList, { reorderVisibleMemos } from './MemoList';
import { Memo } from '@/lib/storage';

const mockMemos: Memo[] = [
  {
    id: '1',
    content: '공부 내용',
    category: 'STUDY',
    priority: 'Medium',
    tags: ['네트워크'],
    createdAt: Date.now(),
    targetDate: '2026-03-10',
    completed: false,
    order: 0,
  },
  {
    id: '2',
    content: '생각 정리',
    category: 'THOUGHT',
    priority: 'Low',
    tags: [],
    createdAt: Date.now() - 1000,
    targetDate: '2026-03-10',
    completed: false,
    order: 1,
  }
];

describe('MemoList Component', () => {
  it('메모 목록을 올바르게 렌더링해야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    // Select 'All' filter to see both STUDY and THOUGHT memos
    const allFilter = screen.getByRole('button', { name: /All/i });
    fireEvent.click(allFilter);

    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    expect(screen.getByText('생각 정리')).toBeInTheDocument();
    // 카테고리 텍스트는 버튼과 배지 두 군데 이상 존재할 수 있음
    expect(screen.getAllByText('STUDY').length).toBeGreaterThan(0);
    expect(screen.getAllByText('THOUGHT').length).toBeGreaterThan(0);
  });

  it('삭제 버튼을 누르면 onDelete 콜백이 호출되어야 함', () => {
    const onDelete = vi.fn();
    render(<MemoList memos={mockMemos} onDelete={onDelete} onRefresh={vi.fn()} />);
    
    const deleteButtons = screen.getAllByLabelText('Delete');
    fireEvent.click(deleteButtons[0]);

    expect(onDelete).toHaveBeenCalledWith('1');
  });

  it('모바일에서 편집 및 삭제 버튼을 기본 노출하고 데스크톱에서는 버튼 영역 hover에만 반응해야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);

    const editButton = screen.getByRole('button', { name: 'Edit' });
    const deleteButton = screen.getByRole('button', { name: 'Delete' });
    const controls = editButton.parentElement;

    expect(deleteButton.parentElement).toBe(controls);
    expect(controls).toHaveClass('opacity-100');
    expect(controls).toHaveClass('md:opacity-0');
    expect(controls).toHaveClass('md:hover:opacity-100');
    expect(controls).toHaveClass('md:focus-within:opacity-100');
    expect(controls?.className).not.toContain('group-hover');
  });

  it('카테고리 필터가 작동해야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    // 기본적으로 'STUDY'가 선택되어 있음 (MemoList.tsx 초기값)
    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    
    // 'THOUGHT' 필터 클릭
    const thoughtFilter = screen.getByRole('button', { name: /THOUGHT/i });
    fireEvent.click(thoughtFilter);

    expect(screen.queryByText('공부 내용')).not.toBeInTheDocument();
    expect(screen.getByText('생각 정리')).toBeInTheDocument();
  });

  it('검색어로 메모를 필터링할 수 있어야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    const searchInput = screen.getByPlaceholderText(/Filter Archive/i);
    
    // 내용 검색
    fireEvent.change(searchInput, { target: { value: '공부' } });
    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    expect(screen.queryByText('생각 정리')).not.toBeInTheDocument();
  });

  it('필터된 화면에서 정렬해도 보이지 않는 메모를 유지해야 함', () => {
    const allMemos: Memo[] = [
      { ...mockMemos[0], id: 'study-a', content: '스터디 A', order: 0 },
      { ...mockMemos[1], id: 'thought-hidden', content: '숨은 생각', order: 1 },
      { ...mockMemos[0], id: 'study-b', content: '스터디 B', order: 2 },
      { ...mockMemos[1], id: 'vault-hidden', content: '숨은 보관', category: 'VAULT', order: 3 },
      { ...mockMemos[0], id: 'study-c', content: '스터디 C', order: 4 },
    ];
    const visibleMemos = allMemos.filter((memo) => memo.category === 'STUDY');

    const reordered = reorderVisibleMemos(allMemos, visibleMemos, 'study-c', 'study-a');

    expect(reordered.map((memo) => memo.id)).toEqual([
      'study-c',
      'thought-hidden',
      'study-a',
      'vault-hidden',
      'study-b',
    ]);
  });
});
