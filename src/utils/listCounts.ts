/**
 * Count for section headers and labels when a list uses server pagination.
 * Without this, headings show `visible.length`, which grows on each infinite-scroll batch.
 */
export function paginatedListTotal(
  serverPaged: boolean,
  apiTotal: number,
  loadedVisibleCount: number,
  adjust = 0,
): number {
  if (!serverPaged) return loadedVisibleCount;
  return Math.max(0, apiTotal - adjust);
}