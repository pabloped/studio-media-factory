import type { Page, PageQuery } from '@aivg/domain';

/**
 * One page of a list. Both backends use it, so a list has the same page size
 * and the same cursor whether it comes from memory or from Postgres: 50 items
 * by default, 200 at most.
 */
export function paginate<T>(items: T[], query?: PageQuery): Page<T> {
  const limit = Math.max(1, Math.min(query?.limit ?? 50, 200));
  const startIndex = query?.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;
  const slice = items.slice(startIndex, startIndex + limit);
  const next = startIndex + slice.length;
  return next < items.length ? { items: slice, nextCursor: String(next) } : { items: slice };
}
