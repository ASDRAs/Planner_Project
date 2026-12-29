import { fireEvent, render, screen, within } from '@testing-library/react';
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
    onOpenWeek: vi.fn(),
    onAdd: vi.fn(),
    actions: { onToggle: vi.fn(async () => {}), onUpdate: vi.fn(async () => {}), onDelete: vi.fn(), onOpenNote: vi.fn() },
  };
}

describe('일정 화면', () => {
  it('오늘 작업과 밀린 작업을 표시하고 미래 항목은 날짜 목록에 표시한다', () => {
    const config = props();
    render(<Dashboard {...config} view="today" memos={[
      fixture('a', '수업', today, { kind: 'appointment', dateRole: 'scheduled', time: '13:30' }),
      fixture('b', '오늘 할 일 예시', today),
      fixture('c', '놓친 마감', '2026-12-14', { kind: 'task', dateRole: 'deadline' }),
      fixture('d', '미래 할 일', '2026-12-18'),
    ]} />);
    expect(screen.getAllByText('13:30')).toHaveLength(2);
    expect(screen.getAllByText('오늘 할 일 예시')).toHaveLength(2);
    expect(screen.getAllByText('놓친 마감')).toHaveLength(2);
    const agenda = within(screen.getByRole('region', { name: '앞뒤 3일 일정' }));
    expect(agenda.getByText('미래 할 일')).toBeInTheDocument();
    expect(screen.getAllByText('미래 할 일')).toHaveLength(1);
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

  it('다른 주의 일정 제목을 검색해 주를 이동하고 찾은 항목에 포커스한다', () => {
    const config = props();
    const memos = [fixture('match', '수업 준비', '2027-01-04'), fixture('other', '회의\n수업 자료', today)];
    const { rerender } = render(<Dashboard {...config} view="week" memos={memos} />);
    const search = screen.getByRole('searchbox', { name: '일정 검색' });
    fireEvent.change(search, { target: { value: ' 수업 ' } });
    const results = within(screen.getByRole('list', { name: '일정 검색 결과' }));
    expect(results.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(results.getByRole('button', { name: /수업 준비/ }));
    expect(config.onReference).toHaveBeenCalledWith('2027-01-04');
    rerender(<Dashboard {...config} reference="2027-01-04" view="week" memos={memos} />);
    expect(screen.getByText('수업 준비').closest('article')?.parentElement).toHaveFocus();
    expect(search).toHaveValue('');
  });

  it('첫 화면에 연도가 바뀌어도 오늘의 앞뒤 3일을 표시하고 선택 날짜의 주간 화면을 요청한다', () => {
    const config = props();
    render(<Dashboard {...config} today="2027-01-01" view="today" memos={[
      fixture('past', '이전 일정', '2026-12-29', { kind: 'appointment', dateRole: 'scheduled' }),
      fixture('next', '다음 주 일정', '2027-01-04', { kind: 'appointment', dateRole: 'scheduled' }),
      fixture('outside', '범위 밖 일정', '2027-01-05', { kind: 'appointment', dateRole: 'scheduled' }),
    ]} />);
    const agenda = within(screen.getByRole('region', { name: '앞뒤 3일 일정' }));
    const days = agenda.getAllByRole('button', { name: /주간 보기$/ });
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveAccessibleName(/12월 29일/);
    expect(days[6]).toHaveAccessibleName(/1월 4일/);
    expect(agenda.getByText('이전 일정')).toBeInTheDocument();
    expect(agenda.getByText('다음 주 일정')).toBeInTheDocument();
    expect(agenda.queryByText('범위 밖 일정')).not.toBeInTheDocument();
    fireEvent.click(days[6]);
    expect(config.onOpenWeek).toHaveBeenCalledWith('2027-01-04');
  });
});
