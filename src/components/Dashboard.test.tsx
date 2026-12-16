import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import type { Memo } from '@/lib/storage';

const fixture = (id: string, content: string, targetDate: string, planner?: Memo['planner']): Memo => ({
  id, content, targetDate, planner, category: 'TODO', createdAt: 0, completed: false, priority: 'Medium', tags: [],
});

const today = '2026-12-16';

function props() {
  return {
    today,
    reference: today,
    onReference: vi.fn(),
    onAdd: vi.fn(),
    actions: { onToggle: vi.fn(async () => {}), onUpdate: vi.fn(async () => {}), onDelete: vi.fn(), onOpenNote: vi.fn() },
  };
}

describe('일정 화면', () => {
  it('오늘 화면이 일정·할 일·밀린 할 일을 보여주고 미래 항목을 숨긴다', () => {
    const config = props();
    render(<Dashboard {...config} view="today" memos={[
      fixture('a', '수업', today, { kind: 'appointment', dateRole: 'scheduled', time: '13:30' }),
      fixture('b', '오늘 할 일 예시', today),
      fixture('c', '놓친 마감', '2026-12-14', { kind: 'task', dateRole: 'deadline' }),
      fixture('d', '미래 할 일', '2026-12-18'),
    ]} />);
    expect(screen.getByText('13:30')).toBeInTheDocument();
    expect(screen.getByText('오늘 할 일 예시')).toBeInTheDocument();
    expect(screen.getByText('놓친 마감')).toBeInTheDocument();
    expect(screen.queryByText('미래 할 일')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '완료 처리' })[0]);
    expect(config.actions.onToggle).toHaveBeenCalledWith('b');
  });

  it('월요일부터 일요일까지 표시하고 다음 주로 이동한다', () => {
    const config = props();
    render(<Dashboard {...config} view="week" memos={[fixture('a', '일요일 일정', '2026-12-20')]} />);
    const addButtons = screen.getAllByRole('button', { name: /에 추가$/ });
    expect(addButtons.map((button) => button.getAttribute('aria-label'))).toEqual(
      ['14', '15', '16', '17', '18', '19', '20'].map((day) => '2026-12-' + day + '에 추가'),
    );
    fireEvent.click(screen.getByRole('button', { name: '다음 주' }));
    expect(config.onReference).toHaveBeenCalledWith('2026-12-21');
    fireEvent.click(addButtons[6]);
    expect(config.onAdd).toHaveBeenCalledWith('2026-12-20');
  });
});
