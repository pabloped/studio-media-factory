import type { Page, PageQuery } from '@aivg/domain';

export function paginate<T>(items: T[], query?: PageQuery): Page<T> {
  const limit = Math.max(1, Math.min(query?.limit ?? 50, 200));
  const startIndex = query?.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;
  const slice = items.slice(startIndex, startIndex + limit);
  const next = startIndex + slice.length;
  return next < items.length ? { items: slice, nextCursor: String(next) } : { items: slice };
}
