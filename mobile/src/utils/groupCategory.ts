import {
  GROUP_EVENT_CATEGORY_ALIASES,
  GROUP_EVENT_CATEGORY_CHOICES,
  type GroupCategory,
  type GroupEventCategoryChoice,
} from '@letssplyt/shared/group.types';

export type GroupExpenseCategoryFilter = 'all' | 'uncategorized' | GroupEventCategoryChoice;

export function groupCategoryLabel(slug: string): string {
  return slug.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

export function canonicalGroupCategory(
  slug: GroupCategory | null,
): GroupEventCategoryChoice | null {
  if (slug == null) {
    return null;
  }
  if ((GROUP_EVENT_CATEGORY_CHOICES as readonly string[]).includes(slug)) {
    return slug as GroupEventCategoryChoice;
  }
  return GROUP_EVENT_CATEGORY_ALIASES[slug] ?? 'other';
}

export function usedGroupCategories(
  events: readonly { category: GroupCategory | null }[],
): GroupEventCategoryChoice[] {
  const used = new Set(
    events
      .map((event) => canonicalGroupCategory(event.category))
      .filter((category): category is GroupEventCategoryChoice => category != null),
  );
  return GROUP_EVENT_CATEGORY_CHOICES.filter((slug) => used.has(slug));
}

export function filterGroupEventsByCategory<T extends { category: GroupCategory | null }>(
  events: readonly T[],
  filter: GroupExpenseCategoryFilter,
): T[] {
  if (filter === 'all') {
    return [...events];
  }
  if (filter === 'uncategorized') {
    return events.filter((event) => event.category == null);
  }
  return events.filter((event) => canonicalGroupCategory(event.category) === filter);
}
