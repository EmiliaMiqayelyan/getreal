import type { ApiProduct } from "@/lib/api/types";

export const LIMIT_ORDER_QUANTITY_LABEL =
  "Limit order quantity to available inventory";

const STORAGE_KEY = "getreal.limitOrderQuantityToInventory";

export const LIMITED_QUANTITY_COPY = {
  badge: "Limited Quantity Item",
  soldOut: "Sold Out",
  maxReached:
    "You can't add more of this item. The available quantity is already in your cart.",
  weeklyReduced:
    "Some items in your weekly order were reduced because of limited inventory.",
} as const;

type StoredLimitMap = Record<string, boolean>;

function readStoredMap(): StoredLimitMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const map: StoredLimitMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "boolean") map[key] = value;
    }
    return map;
  } catch {
    return {};
  }
}

function writeStoredMap(map: StoredLimitMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota / private-mode failures; in-memory catalog still updates.
  }
}

function storageKeys(...ids: Array<string | null | undefined>): string[] {
  return [
    ...new Set(ids.map((id) => id?.trim()).filter(Boolean)),
  ] as string[];
}

/** Persist the admin setting locally as a fallback if the products API omits the field. */
export function persistLimitOrderQuantityToInventory(
  enabled: boolean,
  ...ids: Array<string | null | undefined>
) {
  const keys = storageKeys(...ids);
  if (!keys.length) return;
  const map = readStoredMap();
  for (const key of keys) map[key] = enabled;
  writeStoredMap(map);
}

export function readStoredLimitOrderQuantityToInventory(
  ...ids: Array<string | null | undefined>
): boolean | undefined {
  const map = readStoredMap();
  for (const key of storageKeys(...ids)) {
    if (typeof map[key] === "boolean") return map[key];
  }
  return undefined;
}

export function readApiLimitOrderQuantityToInventory(
  product: ApiProduct | Record<string, unknown> | null | undefined,
): boolean | undefined {
  if (!product || typeof product !== "object") return undefined;
  const record = product as Record<string, unknown>;
  const value =
    record.limitOrderQuantityToAvailableInventory ??
    record.limit_order_quantity_to_available_inventory ??
    record.limitOrderQuantityToInventory ??
    record.limit_order_quantity_to_inventory ??
    record.limitToAvailableInventory ??
    record.limit_to_available_inventory;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Prefer the API value when present. Fall back to the last admin choice stored
 * locally so the checkbox still works if an older API omits the field.
 */
export async function confirmLimitOrderQuantitySaved(
  productId: string,
  expected: boolean,
  fetchProduct: (id: string) => Promise<ApiProduct | Record<string, unknown>>,
): Promise<boolean> {
  const product = await fetchProduct(productId);
  const saved = readApiLimitOrderQuantityToInventory(product);
  return typeof saved === "boolean" ? saved === expected : true;
}

export function resolveLimitOrderQuantityToInventory(
  product: ApiProduct | Record<string, unknown> | null | undefined,
  ...ids: Array<string | null | undefined>
): boolean {
  const fromApi = readApiLimitOrderQuantityToInventory(product);
  if (typeof fromApi === "boolean") {
    persistLimitOrderQuantityToInventory(fromApi, ...ids);
    return fromApi;
  }
  return readStoredLimitOrderQuantityToInventory(...ids) ?? false;
}

export type InventoryLimitInput = {
  limitOrderQuantityToInventory: boolean;
  availableQuantity: number | null;
};

/** `null` means the customer can order without an inventory cap. */
export function maxCustomerOrderQuantity(
  input: InventoryLimitInput,
): number | null {
  if (!input.limitOrderQuantityToInventory) return null;
  if (input.availableQuantity == null) return null;
  return Math.max(0, Math.floor(input.availableQuantity));
}

export function isLimitedProductSoldOut(input: InventoryLimitInput): boolean {
  const max = maxCustomerOrderQuantity(input);
  return max === 0;
}

export function clampCustomerOrderQuantity(
  requested: number,
  input: InventoryLimitInput,
): number {
  const quantity = Math.max(0, Math.floor(requested));
  const max = maxCustomerOrderQuantity(input);
  if (max == null) return quantity;
  return Math.min(quantity, max);
}

export function canIncreaseCustomerOrderQuantity(
  currentQuantity: number,
  input: InventoryLimitInput,
): boolean {
  const max = maxCustomerOrderQuantity(input);
  if (max == null) return true;
  return currentQuantity < max;
}

export type WeeklyPlanInventoryResult = {
  /** Quantity written onto the generated order. */
  orderQuantity: number;
  /** Original weekly-plan quantity, kept for future weeks. */
  plannedQuantity: number;
  reduced: boolean;
};

/**
 * Weekly auto-orders include only currently available units when the item is
 * limited. The saved weekly plan quantity stays unchanged.
 */
export function applyWeeklyPlanInventoryLimit(
  plannedQuantity: number,
  input: InventoryLimitInput,
): WeeklyPlanInventoryResult {
  const planned = Math.max(0, Math.floor(plannedQuantity));
  const orderQuantity = clampCustomerOrderQuantity(planned, input);
  return {
    orderQuantity,
    plannedQuantity: planned,
    reduced: orderQuantity < planned,
  };
}
