import { isApiConfigured } from "@/lib/api/client";
import type { ApiCategory } from "@/lib/api/types";
import { ITEM_CATEGORIES } from "@/types/item";
import { isUuid } from "@/utils/entityIds";

const ORDER_STORAGE_KEY = "getreal.category.order";

/**
 * Category tab order (Products For Sale drag-and-drop).
 *
 * - **All** is not reorderable; only named categories move.
 * - Drag is enabled with `productsChangePlacement` and at least two categories.
 * - **API mode:** `PATCH /categories/reorder` with every category UUID + 1-based `position`.
 *   Customer app uses the same `GET /categories` sort (`position`), so admin and shop stay aligned.
 * - **Offline/demo:** order is stored in `localStorage` and applied to default `ITEM_CATEGORIES`.
 * - Categories without a server UUID cannot be persisted live; the UI rolls back and shows an error.
 * - New or renamed categories from the API merge after ordered names; unknown names trail at the end.
 * - Duplicate tab names are deduped when building the tab list.
 */

function comparePosition(left?: number, right?: number) {
  if (left == null && right == null) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  return left - right;
}

function normalizeCategoryName(name: string) {
  return name.trim().toLowerCase();
}

export function loadOfflineCategoryOrder(): string[] {
  try {
    const raw = localStorage.getItem(ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function saveOfflineCategoryOrder(names: string[]): void {
  try {
    localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(names));
  } catch {
    // ignore quota / private mode
  }
}

/**
 * Rewrite category `position` after a drag on the Products For Sale tab strip.
 * Names missing from `orderedNames` keep their relative order at the end.
 */
export function applyCategoryNameOrder(
  categories: ApiCategory[],
  orderedNames: string[],
): ApiCategory[] {
  if (!orderedNames.length) return categories;

  const byName = new Map(
    categories.map((category) => [
      normalizeCategoryName(category.name ?? ""),
      category,
    ]),
  );
  const seen = new Set<string>();
  const reordered: ApiCategory[] = [];
  let position = 1;

  for (const name of orderedNames) {
    const key = normalizeCategoryName(name);
    if (!key || seen.has(key)) continue;
    const record = byName.get(key);
    if (!record) continue;
    seen.add(key);
    reordered.push({ ...record, position });
    position += 1;
  }

  for (const category of categories) {
    const key = normalizeCategoryName(category.name ?? "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    reordered.push({ ...category, position });
    position += 1;
  }

  if (reordered.length !== categories.length) return categories;
  const unchanged = reordered.every((category, index) => {
    const previous = categories[index];
    return (
      category.id === previous?.id &&
      category.name === previous?.name &&
      category.position === previous?.position
    );
  });
  return unchanged ? categories : reordered;
}

export function categoryReorderPayload(
  categories: ApiCategory[],
): Array<{ id: string; position: number }> {
  const items: Array<{ id: string; position: number }> = [];
  for (const category of categories) {
    if (typeof category.position !== "number") continue;
    const id =
      category.id && isUuid(category.id) ? category.id.trim() : undefined;
    if (!id) continue;
    items.push({ id, position: category.position });
  }
  return items;
}

/** Category names for tabs and selects. API names win; the local list is only for offline mode. */
export function categoryNamesFromCatalog(
  categories: Array<Pick<ApiCategory, "name" | "position">>,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const ordered = [...categories].sort((left, right) =>
    comparePosition(left.position, right.position),
  );
  for (const category of ordered) {
    const name = category.name?.trim() ?? "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  if (names.length > 0) return names;
  if (isApiConfigured()) return [];
  const saved = loadOfflineCategoryOrder();
  const defaults = [...ITEM_CATEGORIES];
  if (!saved.length) return defaults;
  const savedOrder = saved.filter((name) =>
    defaults.some(
      (entry) => entry.toLowerCase() === name.trim().toLowerCase(),
    ),
  );
  const rest = defaults.filter(
    (entry) =>
      !savedOrder.some(
        (name) => name.trim().toLowerCase() === entry.toLowerCase(),
      ),
  );
  return [...savedOrder, ...rest];
}
