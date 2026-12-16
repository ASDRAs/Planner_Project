import { describe, expect, it } from 'vitest';
import { decodePlannerTags, encodePlannerTags, plannerWeek } from './planner';

describe('planner metadata', () => {
  it('round-trips user tags, including strings that resemble a wire tag', () => {
    const tags = ['수업', '::planner/v1::{"kind":"task"}', '::planner/v2::unknown', '::planner/tag::test'];
    const planner = { kind: 'appointment', dateRole: 'scheduled', time: '14:00', sourceNoteId: 'original' } as const;
    expect(decodePlannerTags(encodePlannerTags(tags, planner))).toMatchObject({ tags, planner });
  });

  it('preserves unknown versions and malformed legacy tags verbatim', () => {
    for (const tag of ['::planner/v2::{}', '::planner/v1::{broken']) {
      expect(decodePlannerTags(['기존', tag])).toEqual({ tags: ['기존', tag] });
    }
  });

  it('retains a metadata-shaped user tag on notes without planner fields', () => {
    const tags = ['::planner/v1::{"kind":"task"}', '::planner/tag::example'];
    expect(decodePlannerTags(encodePlannerTags(tags))).toEqual({ tags, planner: undefined });
  });

  it('keeps metadata when an older client appends a user tag', () => {
    const planner = { kind: 'note' } as const;
    expect(decodePlannerTags([...encodePlannerTags(['앞 태그'], planner), '추가 태그'])).toMatchObject({
      tags: ['앞 태그', '추가 태그'],
      planner,
    });
  });

  it('keeps Sunday in the week that started the previous Monday', () => {
    expect(plannerWeek('2027-01-03')).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ]);
  });
});
