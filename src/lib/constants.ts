import type { Category } from './memo/types';

export const LOCAL_MEMO_STORAGE_KEY = 'daily-planner-memos';
export const LOCAL_DELETED_MEMO_STORAGE_KEY = 'daily-planner-deleted-ids';

export const CATEGORY_VALUES: Category[] = ['GAME_DESIGN', 'VAULT', 'THOUGHT', 'TODO'];
export const CATEGORY_FILTER_VALUES: Array<Category | 'All'> = [
  'All',
  'GAME_DESIGN',
  'VAULT',
  'THOUGHT',
];
export const CATEGORY_VALUES_TODO_FIRST: Category[] = [
  'TODO',
  'GAME_DESIGN',
  'VAULT',
  'THOUGHT',
];

export function isCategory(value: unknown): value is Category {
  return CATEGORY_VALUES.some((category) => category === value);
}
