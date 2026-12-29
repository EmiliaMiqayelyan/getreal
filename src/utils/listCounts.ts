/**
 * Count for section headers when a list uses server pagination.
 * Without this, headings show loaded row count, which grows on each scroll batch.
 *
 * Use `knownInOtherSection` when the API returns one total for a list split into
 * two sections (e.g. active vs blocked): active ≈ total − blocked loaded so far.
 * Do not use that trick for the other section — it would show `total − active`
 * and look like the active count while you scroll.
 */
export function paginatedListTotal(
  serverPaged: boolean,
  apiTotal: number,
  loadedVisibleCount: number,
  knownInOtherSection = 0,
): number {
  if (!serverPaged) return loadedVisibleCount;
  return Math.max(0, apiTotal - knownInOtherSection);
}
