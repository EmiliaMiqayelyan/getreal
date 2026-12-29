import type { PaginatedResult } from "./types";

/** Load every page of a list so an export is not limited to the scrolled window. */
export async function collectPaginated<T>(
  load: (page: number, limit: number) => Promise<PaginatedResult<T>>,
  limit = 100,
): Promise<T[]> {
  const collected: T[] = [];
  let page = 1;

  while (page < 200) {
    const result = await load(page, limit);
    collected.push(...result.items);
    if (result.items.length === 0) break;
    if (collected.length >= result.total) {
      // Without pagination metadata `total` falls back to this page's length,
      // so a full page whose total equals its own size may not be the end.
      const totalIsPageFallback = result.total === result.items.length;
      if (!totalIsPageFallback || result.items.length < limit) break;
    }
    page += 1;
  }

  return collected;
}
