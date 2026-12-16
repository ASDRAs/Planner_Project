import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import MemoList, { reorderVisibleMemos } from './MemoList';
import { Memo } from '@/lib/storage';

const mockMemos: Memo[] = [
  {
    id: '1',
    content: '공부 내용',
    category: 'VAULT',
    priority: 'Medium',
    tags: ['네트워크', '수업'],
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
    folder: '생각',
    createdAt: Date.now() - 1000,
    targetDate: '2026-03-10',
    completed: false,
    order: 1,
  }
];

describe('MemoList Component', () => {
  it('메모 목록을 올바르게 렌더링해야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    expect(screen.getByRole('button', { name: '모든 노트' })).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    expect(screen.getByText('생각 정리')).toBeInTheDocument();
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

    const [editButton] = screen.getAllByRole('button', { name: 'Edit' });
    const [deleteButton] = screen.getAllByRole('button', { name: 'Delete' });
    const controls = editButton.parentElement;

    expect(deleteButton.parentElement).toBe(controls);
    expect(controls).toHaveClass('opacity-100');
    expect(controls).toHaveClass('md:opacity-0');
    expect(controls).toHaveClass('md:hover:opacity-100');
    expect(controls).toHaveClass('md:focus-within:opacity-100');
    expect(controls?.className).not.toContain('group-hover');
  });

  it('여러 태그가 달린 노트는 각 태그에서 보이고 태그 없는 노트도 찾을 수 있다', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    
    for (const tag of ['#네트워크', '#수업']) {
      fireEvent.click(screen.getByRole('button', { name: tag }));
      expect(screen.getByText('공부 내용')).toBeInTheDocument();
      expect(screen.queryByText('생각 정리')).not.toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('button', { name: '태그 없음' }));

    expect(screen.queryByText('공부 내용')).not.toBeInTheDocument();
    expect(screen.getByText('생각 정리')).toBeInTheDocument();
  });

  it('검색어로 메모를 필터링할 수 있어야 함', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    
    const searchInput = screen.getByRole('textbox', { name: '노트 검색' });
    
    // 내용 검색
    fireEvent.change(searchInput, { target: { value: '#네트워크' } });
    expect(screen.getByText('공부 내용')).toBeInTheDocument();
    expect(screen.queryByText('생각 정리')).not.toBeInTheDocument();
  });

  it('태그 화면에서도 기존 폴더로 노트를 찾을 수 있다', () => {
    render(<MemoList memos={mockMemos} onDelete={vi.fn()} onRefresh={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: '폴더 필터' }), { target: { value: '생각' } });
    expect(screen.getByText('생각 정리')).toBeInTheDocument();
    expect(screen.queryByText('공부 내용')).not.toBeInTheDocument();
  });

  it('필터된 화면에서 정렬해도 보이지 않는 메모를 유지해야 함', () => {
    const allMemos: Memo[] = [
      { ...mockMemos[0], id: 'study-a', content: '스터디 A', order: 0 },
      { ...mockMemos[1], id: 'thought-hidden', content: '숨은 생각', order: 1 },
      { ...mockMemos[0], id: 'study-b', content: '스터디 B', order: 2 },
      { ...mockMemos[1], id: 'game-hidden', content: '숨은 게임 메모', category: 'GAME_DESIGN', order: 3 },
      { ...mockMemos[0], id: 'study-c', content: '스터디 C', order: 4 },
    ];
    const visibleMemos = allMemos.filter((memo) => memo.category === 'VAULT');

    const reordered = reorderVisibleMemos(allMemos, visibleMemos, 'study-c', 'study-a');

    expect(reordered.map((memo) => memo.id)).toEqual([
      'study-c',
      'thought-hidden',
      'study-a',
      'game-hidden',
      'study-b',
    ]);
  });
});
