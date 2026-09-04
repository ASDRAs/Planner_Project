import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import { getRelativeDateString } from '@/lib/dateUtils';
import type { Memo } from '@/lib/storage';

vi.mock('@/lib/storage', () => ({
  updateMemo: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  validateSession: vi.fn().mockResolvedValue({ isValid: false, userId: null }),
}));

function createMemo(id: string, content: string, dayOffset: number): Memo {
  return {
    id,
    content,
    category: 'TODO',
    priority: 'Medium',
    tags: [],
    createdAt: Date.now() + dayOffset,
    targetDate: getRelativeDateString(dayOffset),
    completed: false,
  };
}

describe('Dashboard quest schedule window', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows only yesterday through D+3 by default and expands future schedules from the bottom view button', () => {
    const memos = [
      createMemo('past', '범위 이전 일정', -2),
      createMemo('yesterday', '어제 일정', -1),
      createMemo('today', '오늘 일정', 0),
      createMemo('three-days', '3일 후 일정', 3),
      createMemo('four-days', '4일 후 일정', 4),
    ];

    render(
      <Dashboard
        memos={memos}
        onToggle={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.queryByText('범위 이전 일정')).not.toBeInTheDocument();
    expect(screen.getByText('어제 일정')).toBeInTheDocument();
    expect(screen.getByText('오늘 일정')).toBeInTheDocument();
    expect(screen.getByText('3일 후 일정')).toBeInTheDocument();
    expect(screen.queryByText('4일 후 일정')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /View Future Schedule/i }));

    expect(screen.queryByText('범위 이전 일정')).not.toBeInTheDocument();
    expect(screen.getByText('4일 후 일정')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Compact View/i })).toBeInTheDocument();
  }, 10000);

  it('keeps past schedules in the Past Log modal', async () => {
    const memos = [
      createMemo('past', '범위 이전 일정', -2),
      createMemo('today', '오늘 일정', 0),
    ];

    render(
      <Dashboard
        memos={memos}
        onToggle={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.queryByText('범위 이전 일정')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Past Log/i }));

    expect(await screen.findByText('범위 이전 일정')).toBeInTheDocument();
  });

  it('refreshes date sections after local midnight without a reload', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 10, 23, 59, 50));

    const memos = [
      createMemo('tomorrow', '자정 이후 오늘 일정', 1),
    ];

    render(
      <Dashboard
        memos={memos}
        onToggle={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.getByText('자정 이후 오늘 일정').closest('section')).toHaveTextContent('Tomorrow');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(screen.getByText('자정 이후 오늘 일정').closest('section')).toHaveTextContent('Today');
  });


  it('keeps row edit and delete controls visible on mobile and reveals them only from the control cluster on desktop', () => {
    render(
      <Dashboard
        memos={[createMemo('today', '오늘 일정', 0)]}
        onToggle={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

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
});
