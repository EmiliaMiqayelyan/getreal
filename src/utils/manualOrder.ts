import type { Distributor } from "@/types/distributor";
import type {
  ManualCatalogItem,
  ManualLine,
  PlacedOrderItem,
} from "@/types/distributorOrder";
import type { Item } from "@/types/item";
import type { ProductForSale } from "@/types/productForSale";
import type { Source } from "@/types/source";
import { findByEntityRef, matchesEntityRef } from "@/utils/entityIds";
import {
  deliveryDateIdFromValue,
  parseDeliveryDateId,
} from "@/utils/deliveryCalendar";
import { formatClock } from "@/utils/format";
import { getItemDisplayName, getItemUnitLabel } from "@/utils/items";

function resolveItemSourceName(item: Item, sources: Source[]) {
  if (item.source.trim()) return item.source;
  if (!item.sourceId) return "";
  return findByEntityRef(sources, item.sourceId)?.name ?? "";
}

function itemBelongsToDistributor(
  item: Item,
  distributorName: string,
  distributor: Distributor | undefined,
) {
  if (item.distributor === distributorName) return true;
  if (!distributor || !item.distributorId) return false;
  return matchesEntityRef(distributor, item.distributorId);
}

export function toManualCatalogItem(
  item: Item,
  sources: Source[] = [],
): ManualCatalogItem {
  const source = resolveItemSourceName(item, sources);
  return {
    id: item.id,
    sku: item.id,
    name: getItemDisplayName(item),
    distributor: item.distributor,
    source: source || "Unassigned source",
    inStock: 0,
    price: item.buyingPrice,
    unit: getItemUnitLabel(item) || "Each",
    sourcePer: item.sourcePer,
    piecesPerCase: item.sourcePer === "Case" ? Math.max(0, item.contents) : 0,
  };
}

/** Catalog lines for Create Manual Order, built from live Items for the selected distributor. */
export function getManualCatalogForDistributor(
  distributorName: string,
  items: Item[],
  sources: Source[] = [],
  distributors: Distributor[] = [],
) {
  const distributor = distributors.find(
    (entry) => entry.name === distributorName,
  );

  return items
    .filter((item) =>
      itemBelongsToDistributor(item, distributorName, distributor),
    )
    .map((item) => toManualCatalogItem(item, sources));
}

export function getAddableManualItems(
  distributorName: string,
  lines: ManualLine[],
  items: Item[],
  sources: Source[] = [],
  distributors: Distributor[] = [],
) {
  const visibleIds = new Set(lines.map((line) => line.id));
  return getManualCatalogForDistributor(
    distributorName,
    items,
    sources,
    distributors,
  ).filter((item) => !visibleIds.has(item.id));
}

export function createManualLines(items: ManualCatalogItem[]): ManualLine[] {
  return items.map((item) => ({ ...item, quantity: 0 }));
}

function productForCatalogLine(
  line: ManualCatalogItem,
  products: ProductForSale[],
  catalogItems: Item[],
) {
  const catalogItem =
    catalogItems.find(
      (item) => item.id === line.id || item.recordId === line.id,
    ) ?? null;
  return products.find((entry) => {
    if (
      entry.itemId === line.id ||
      entry.itemId === line.sku ||
      entry.id === line.sku ||
      entry.recordId === line.sku
    ) {
      return true;
    }
    if (
      catalogItem &&
      (entry.itemId === catalogItem.id || entry.itemId === catalogItem.recordId)
    ) {
      return true;
    }
    return (
      entry.merchandisingName === line.name ||
      entry.id === line.name ||
      entry.recordId === line.name
    );
  });
}

function orderItemMatchesLine(
  item: PlacedOrderItem,
  line: ManualLine,
  products: ProductForSale[],
  catalogItems: Item[],
) {
  if (item.productId) {
    const product = productForCatalogLine(line, products, catalogItems);
    if (
      product &&
      (product.recordId === item.productId || product.id === item.productId)
    ) {
      return true;
    }
  }
  if (
    item.sku &&
    item.sku !== "—" &&
    (item.sku === line.sku || item.sku === line.id)
  ) {
    return true;
  }
  return item.itemName.trim().toLowerCase() === line.name.trim().toLowerCase();
}

/** Copy quantities from a placed order onto the distributor catalog lines. */
export function applyOrderItemsToManualLines(
  lines: ManualLine[],
  orderItems: PlacedOrderItem[],
  products: ProductForSale[] = [],
  catalogItems: Item[] = [],
): ManualLine[] {
  const used = new Set<number>();
  const next = lines.map((line) => {
    const index = orderItems.findIndex(
      (item, itemIndex) =>
        !used.has(itemIndex) &&
        orderItemMatchesLine(item, line, products, catalogItems),
    );
    if (index < 0) return { ...line, quantity: 0 };
    used.add(index);
    return {
      ...line,
      quantity: Math.max(0, Number(orderItems[index].quantity) || 0),
    };
  });

  for (const [index, item] of orderItems.entries()) {
    if (used.has(index) || item.quantity <= 0) continue;
    next.push({
      id: item.productId || item.sku || `edit-${index}`,
      sku: item.sku,
      name: item.itemName,
      distributor: "",
      source: item.source || "Unassigned source",
      inStock: 0,
      price: item.price,
      unit: item.unit || "Each",
      sourcePer: "Unit",
      piecesPerCase: 0,
      quantity: item.quantity,
    });
  }
  return next;
}

export function productIdForManualLine(
  line: ManualLine,
  products: ProductForSale[],
  catalogItems: Item[] = [],
  orderItems: PlacedOrderItem[] = [],
) {
  const matched = orderItems.find((item) =>
    orderItemMatchesLine(item, line, products, catalogItems),
  );
  if (matched?.productId) return matched.productId;
  const product = productForCatalogLine(line, products, catalogItems);
  return product?.recordId || product?.id;
}

export function deliveryDateIdFromOrder(input: {
  deliveryDateId?: string;
  deliveryDateIso?: string;
}) {
  return (
    input.deliveryDateId?.trim() ||
    deliveryDateIdFromValue(input.deliveryDateIso) ||
    ""
  );
}

/** Match a stored delivery instant to a distributor time slot. */
export function timeSlotFromDeliveryIso(
  iso: string | undefined,
  options: string[],
) {
  if (!iso?.trim()) return options[0] ?? "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return options[0] ?? "";
  const hhmm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const clock = formatClock(hhmm);
  return (
    options.find(
      (slot) =>
        slot === hhmm ||
        slot === clock ||
        formatClock(slot) === clock ||
        slot.replace(/^0/, "") === hhmm.replace(/^0/, ""),
    ) ||
    options[0] ||
    hhmm
  );
}

export function formatManualDeliveryLabel(
  deliveryDate: string,
  timeSlot: string,
) {
  if (!deliveryDate) return "Select delivery date and time";

  const date = new Date(`${deliveryDate}T12:00:00`);
  const day = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  if (!timeSlot) return day;
  return `${day}, ${timeSlot}`;
}

const WEEKDAY_SHORT = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;

function parseSlotStart(timeSlot: string) {
  const match = timeSlot
    .trim()
    .match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/**
 * INTEGRATION: POST /orders `deliveryDate` must be this instant. The server
 * should reject a time that is not in the future or not listed on
 * `distributor.deliverySchedule` for that weekday.
 */
export function toOrderDeliveryDateIso(
  dateYmd: string,
  timeSlot = "",
): string | undefined {
  if (!dateYmd.trim()) return undefined;

  const [year, month, day] = dateYmd.split("-").map(Number);
  if (!year || !month || !day) return undefined;

  const parsed = parseSlotStart(timeSlot);
  const hours = parsed?.hours ?? 12;
  const minutes = parsed?.minutes ?? 0;

  const date = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

export function weekdayKeyForDateId(dateYmd: string) {
  const date = parseDeliveryDateId(dateYmd);
  if (!date) return "";
  return WEEKDAY_SHORT[date.getDay()] ?? "";
}

/** Times for the selected day, or the distributor's times when that day has none. */
export function deliveryTimesForDate(
  distributor: Distributor | undefined,
  dateYmd: string,
) {
  if (!distributor || !dateYmd) return [];
  const slots = distributor.deliveryDays ?? [];
  const weekday = weekdayKeyForDateId(dateYmd);
  const forDay = weekday
    ? slots
        .filter((slot) => slot.day === weekday && slot.time.trim())
        .map((slot) => slot.time.trim())
    : [];
  const times =
    forDay.length > 0
      ? forDay
      : slots.map((slot) => slot.time.trim()).filter(Boolean);
  return Array.from(new Set(times));
}

/**
 * Manual orders must be scheduled in the future. Any calendar day is allowed.
 */
export function manualDeliveryError(input: {
  distributor: Distributor | undefined;
  dateYmd: string;
  timeSlot: string;
  now?: Date;
  /** Keep the original slot when editing an order whose delivery is no longer in the future. */
  allowExisting?: boolean;
  existingDateYmd?: string;
  existingTimeSlot?: string;
}) {
  const slots = input.distributor?.deliveryDays ?? [];
  const keepingExisting =
    Boolean(input.allowExisting) &&
    input.dateYmd === (input.existingDateYmd ?? "") &&
    input.timeSlot === (input.existingTimeSlot ?? "");
  if (!input.distributor) return "Select a distributor.";
  if (
    !keepingExisting &&
    (slots.length === 0 || slots.every((slot) => !slot.time.trim()))
  ) {
    return "This distributor has no delivery days and times. Add them before creating an order.";
  }
  if (!input.dateYmd) return "Select a delivery date.";
  const times = deliveryTimesForDate(input.distributor, input.dateYmd);
  if (!keepingExisting && times.length === 0) {
    return "This distributor has no delivery times.";
  }
  if (!input.timeSlot) return "Select a delivery time.";
  if (!keepingExisting && !times.includes(input.timeSlot)) {
    return "That time is not on this distributor's delivery schedule.";
  }
  if (keepingExisting) return "";
  const iso = toOrderDeliveryDateIso(input.dateYmd, input.timeSlot);
  const when = iso ? new Date(iso) : null;
  const now = input.now ?? new Date();
  if (!when || when.getTime() <= now.getTime()) {
    return "Delivery date and time must be in the future.";
  }
  return "";
}
