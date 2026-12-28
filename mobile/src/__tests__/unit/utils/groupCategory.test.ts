import { describe, expect, it } from '@jest/globals';
import {
  canonicalGroupCategory,
  filterGroupEventsByCategory,
  groupCategoryLabel,
  usedGroupCategories,
} from '../../../utils/groupCategory';

describe('groupCategory', () => {
  it('titles slugs for display', () => {
    expect(groupCategoryLabel('accommodation')).toBe('Accommodation');
    expect(groupCategoryLabel('car_rental')).toBe('Car Rental');
  });

  it('folds redundant slugs into major types', () => {
    expect(canonicalGroupCategory('hotel')).toBe('accommodation');
    expect(canonicalGroupCategory('airbnb')).toBe('accommodation');
    expect(canonicalGroupCategory('coffee')).toBe('drinks');
    expect(canonicalGroupCategory('taxi')).toBe('transport');
    expect(canonicalGroupCategory('food')).toBe('food');
  });

  it('returns used major categories in picker order', () => {
    expect(
      usedGroupCategories([
        { category: 'hotel' },
        { category: 'food' },
        { category: null },
        { category: 'airbnb' },
        { category: 'taxi' },
      ]),
    ).toEqual(['food', 'accommodation', 'transport']);
  });

  it('filters events by major category including aliases', () => {
    const events = [
      { id: '1', category: 'food' as const },
      { id: '2', category: null },
      { id: '3', category: 'hotel' as const },
      { id: '4', category: 'taxi' as const },
    ];
    expect(filterGroupEventsByCategory(events, 'all').map((row) => row.id)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(filterGroupEventsByCategory(events, 'accommodation').map((row) => row.id)).toEqual([
      '3',
    ]);
    expect(filterGroupEventsByCategory(events, 'transport').map((row) => row.id)).toEqual(['4']);
    expect(filterGroupEventsByCategory(events, 'uncategorized').map((row) => row.id)).toEqual([
      '2',
    ]);
  });
});
