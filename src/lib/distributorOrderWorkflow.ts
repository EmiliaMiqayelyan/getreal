import type { Item } from "@/types/item";
import type { ProductForSale } from "@/types/productForSale";
import type {
  PreviewRow,
  ReviewGroup,
  ReviewLine,
  WorkingOrderRow,
} from "@/types/distributorOrder";
import type { AggregateDemand, AggregateDemandItem } from "@/lib/api/orders";
import { centsToDollars } from "@/lib/api/mappers";
import { isUuid, recordRef } from "@/utils/entityIds";
import {
  deliveryDateIdFromValue,
  formatExpectedDelivery,
  isWednesdayDateId,
  parseDeliveryDateId,
  deliveryWeekId,
  startOfLocalDay,
  toDeliveryDateId,
  upcomingWednesday,
} from "@/utils/deliveryCalendar";

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/**
 * Order List demand comes from GET /orders/distributor/aggregate-demand.
 * In Progress comes from GET /orders?type=distributor&active=true and
 * Delivered from GET /orders?type=distributor&status=delivered.
 * Order Now / Order All / Create Order call POST /orders.
 */

export type DemandPhase = "open" | "partial";

export type DemandOrder = {
  id: string;
  deliveryDateId: string;
  /**
   * Every delivery label from aggregate-demand. The payload does not split
   * items by date, so the same lines are shown for each of these dates.
   */
  appliesToDateIds: string[];
  deliveryLabel: string;
  phase: DemandPhase;
  lines: WorkingOrderRow[];
  sentDistributors: string[];
  /** Snapshot of each source order at the moment Order Now was clicked. */
  sentGroups: ReviewGroup[];
};

function readNumber(value: unknown, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function readOptionalNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** "Wed, Jul 14" or "2026-07-14" → `YYYY-MM-DD`. Year is inferred when omitted. */
export function parseAggregateDateLabel(label: string, today = new Date()) {
  const trimmed = label.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const [year, month, day] = trimmed.slice(0, 10).split("-").map(Number);
    if (!year || !month || !day) return "";
    return toDeliveryDateId(new Date(year, month - 1, day));
  }

  const match = trimmed.match(
    /(?:[A-Za-z]{3},?\s+)?([A-Za-z]{3})\s+(\d{1,2})(?:,?\s+(\d{4}))?$/,
  );
  if (!match) return "";
  const month = MONTH_INDEX[match[1].toLowerCase()];
  const day = Number(match[2]);
  const explicitYear = match[3] ? Number(match[3]) : undefined;
  if (month == null || !day) return "";

  if (explicitYear) {
    return toDeliveryDateId(new Date(explicitYear, month, day));
  }

  const start = startOfLocalDay(today).getTime();
  const thisYear = new Date(today.getFullYear(), month, day);
  if (thisYear.getTime() >= start - 30 * 24 * 60 * 60 * 1000) {
    return toDeliveryDateId(thisYear);
  }
  return toDeliveryDateId(new Date(today.getFullYear() + 1, month, day));
}

function calendarDayId(value: string) {
  const trimmed = value.trim();
  // A date-only value is already the delivery day. A timestamp has to be read
  // in local time: `new Date` JSON from a SQL date is the previous UTC day
  // in timezones ahead of UTC, and the date prefix would hide that delivery.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  return deliveryDateIdFromValue(trimmed);
}

function dateIdFromAggregateEntry(
  entry: string | { deliveryDate?: string } | null | undefined,
  today: Date,
) {
  if (!entry) return "";
  if (typeof entry === "string") {
    return calendarDayId(entry) || parseAggregateDateLabel(entry, today);
  }
  const value = entry.deliveryDate?.trim() ?? "";
  if (!value) return "";
  return calendarDayId(value) || parseAggregateDateLabel(value, today);
}

/**
 * Calendar days that have customer orders, exactly as the server groups them,
 * so each one can be sent back as `?deliveryDate=`.
 */
export function aggregateDemandDayIds(demand: AggregateDemand, today = new Date()) {
  return [
    ...new Set(
      (demand.dates ?? [])
        .map((entry) => dateIdFromAggregateEntry(entry, today))
        .filter(Boolean),
    ),
  ].sort();
}

function uniqueWednesdayIds(ids: string[]) {
  return [
    ...new Set(
      ids
        .map((id) => deliveryWeekId(id))
        .filter((id) => id && isWednesdayDateId(id)),
    ),
  ];
}

function eachAggregateItem(
  demand: AggregateDemand,
  visit: (item: AggregateDemandItem) => void,
) {
  for (const distributor of demand.distributors ?? []) {
    for (const source of distributor.sources ?? []) {
      for (const category of source.categories ?? []) {
        for (const item of category.items ?? []) visit(item);
      }
    }
  }
}

/** True when aggregate-demand includes at least one order line. */
export function aggregateDemandHasItems(demand: AggregateDemand) {
  let found = false;
  eachAggregateItem(demand, () => {
    found = true;
  });
  return found;
}

/** Position of the first entry carrying each key, for O(1) "first match" lookups. */
type FirstIndex<T> = { list: T[]; positions: Map<string, number> };

function indexFirstByKeys<T>(
  list: T[],
  keysOf: (entry: T) => (string | undefined)[],
): FirstIndex<T> {
  const positions = new Map<string, number>();
  list.forEach((entry, position) => {
    for (const key of keysOf(entry)) {
      if (key && !positions.has(key)) positions.set(key, position);
    }
  });
  return { list, positions };
}

/** Same result as `list.find` matching any non-empty ref against the indexed keys. */
function firstMatch<T>(index: FirstIndex<T>, refs: string[]): T | undefined {
  let best = -1;
  for (const ref of refs) {
    if (!ref) continue;
    const position = index.positions.get(ref);
    if (position !== undefined && (best === -1 || position < best)) {
      best = position;
    }
  }
  return best === -1 ? undefined : index.list[best];
}

function indexProducts(products: ProductForSale[]) {
  return indexFirstByKeys(products, (entry) => [
    entry.itemId,
    entry.id,
    entry.recordId,
  ]);
}

function indexCatalogItems(items: Item[]) {
  return indexFirstByKeys(items, (item) => [item.recordId, item.id]);
}

function resolveOrderProductId(
  explicitProductId: string | undefined,
  itemId: string,
  itemCode: string,
  products: FirstIndex<ProductForSale>,
) {
  if (explicitProductId && isUuid(explicitProductId)) return explicitProductId;
  const product = firstMatch(products, [itemId, itemCode]);
  return product ? recordRef(product) : undefined;
}

function findCatalogItem(
  itemId: string,
  itemCode: string,
  items: FirstIndex<Item>,
) {
  return firstMatch(items, [itemId, itemCode]);
}

function inferSourcePer(label?: string | null): "Unit" | "Case" | undefined {
  const normalized = label?.trim().toLowerCase() ?? "";
  if (!normalized) return undefined;
  if (normalized === "unit" || normalized === "lb" || normalized === "lbs") {
    return "Unit";
  }
  if (normalized.includes("case")) return "Case";
  return undefined;
}

function resolveUnit(match: Item | undefined, apiUnit?: string) {
  if (apiUnit?.trim()) return apiUnit.trim();
  if (!match) return "";
  const single = match.singleItemUnit.trim();
  if (single) return single;
  if (match.sourcePer === "Case") return match.caseBy.trim() || "Case";
  return match.sourcePer.trim();
}

/**
 * Lines belong to `dates` (customer delivery week). `dateReceivingBy` is the
 * column value: the customer order's own calendar day, or the open shipment
 * day when quantity is already incoming.
 * Pass `assignDateId` for the Wednesday chip and `orderDateId` for the exact
 * day this payload was loaded for.
 */
export function mapAggregateDemand(input: {
  demand: AggregateDemand;
  products: ProductForSale[];
  items: Item[];
  assignDateId?: string;
  /** Exact `YYYY-MM-DD` requested from aggregate-demand. Not the Wednesday chip. */
  orderDateId?: string;
  today?: Date;
}): { orders: DemandOrder[]; dateIds: string[] } {
  const today = input.today ?? new Date();
  const announcedDateIds = uniqueWednesdayIds(
    (input.demand.dates ?? []).map((entry) =>
      dateIdFromAggregateEntry(entry, today),
    ),
  );
  const buckets = new Map<string, WorkingOrderRow[]>();
  const productIndex = indexProducts(input.products);
  const itemIndex = indexCatalogItems(input.items);

  for (const distributor of input.demand.distributors ?? []) {
    const distributorName = distributor.name?.trim() || "Distributor";
    for (const source of distributor.sources ?? []) {
      const sourceName = source.name?.trim() || "Source";
      for (const category of source.categories ?? []) {
        const categoryName = category.name?.trim() || "Other";
        for (const item of category.items ?? []) {
          const itemId = item.itemId?.trim() || "";
          const itemCode = item.itemCode?.trim() || "";
          const itemName = item.itemName?.trim() || "Item";
          const catalogItem = findCatalogItem(itemId, itemCode, itemIndex);
          const sourcePer =
            catalogItem?.sourcePer ??
            inferSourcePer(
              item.buyingUnit || item.singleItemUnit || item.unit,
            );
          const piecesPerCase =
            sourcePer === "Case"
              ? Math.max(
                  0,
                  catalogItem?.contents || readNumber(item.qtyPerUnit),
                )
              : undefined;
          const custOrderTotal = readNumber(item.customerOrderTotal);
          const inStock = readOptionalNumber(item.inStock);
          const qtyNeeded = readOptionalNumber(item.qtyNeeded);
          // qtyNeeded already subtracts stock and open distributor orders, so
          // 0 means this demand was ordered and must not be listed again.
          if (qtyNeeded != null && qtyNeeded <= 0) continue;
          const suggestedQty =
            qtyNeeded ?? Math.max(0, custOrderTotal - (inStock ?? 0));
          // Live docs use qtyReceiving; older payloads used quantityReceiving.
          const qtyReceiving = readNumber(
            item.qtyReceiving ?? item.quantityReceiving,
          );
          // The chip is the Wednesday of the delivery week. The column must
          // stay on the order's own day, even when that day is not Wednesday.
          // Prefer item.deliveryDate (current API), then older orderDeliveryDate,
          // then the distributor bucket date, then the requested query day.
          const exactOrderDateId =
            calendarDayId(item.deliveryDate?.trim() || "") ||
            calendarDayId(item.orderDeliveryDate?.trim() || "") ||
            calendarDayId(distributor.deliveryDate?.trim() || "") ||
            calendarDayId(input.orderDateId?.trim() || "");
          const incomingDateId =
            qtyReceiving > 0
              ? calendarDayId(item.dateReceivingBy?.trim() || "")
              : "";
          const lineDateId =
            deliveryWeekId(
              input.assignDateId ||
                exactOrderDateId ||
                announcedDateIds[0] ||
                toDeliveryDateId(upcomingWednesday(today)),
            ) || toDeliveryDateId(upcomingWednesday(today));
          const receivingDateId = incomingDateId || exactOrderDateId;
          const receivingDate = receivingDateId
            ? parseDeliveryDateId(receivingDateId)
            : null;
          const row: WorkingOrderRow = {
            id: [
              distributor.id || distributorName,
              source.id || sourceName,
              itemId || itemCode || itemName,
              exactOrderDateId,
            ].join("::"),
            sku: itemCode || itemId,
            catalogItemId: itemId || undefined,
            itemName,
            category: item.categoryName?.trim() || categoryName,
            custOrderTotal,
            inStock,
            qtyReceiving,
            dateReceivingBy: receivingDate
              ? formatExpectedDelivery(receivingDate)
              : "",
            suggestedQty,
            quantity: 0,
            productId: resolveOrderProductId(
              item.productId,
              itemId,
              itemCode,
              productIndex,
            ),
            options: [
              {
                distributor: distributorName,
                distributorId:
                  item.distributorId?.trim() ||
                  distributor.id?.trim() ||
                  undefined,
                source: item.sourceName?.trim() || sourceName,
                price: centsToDollars(readNumber(item.buyingPrice)),
                unit: resolveUnit(
                  catalogItem,
                  // Prefer the piece label; Case items only have buyingUnit.
                  item.singleItemUnit || item.buyingUnit || item.unit,
                ),
                qtyPerUnit: Math.max(0, readNumber(item.qtyPerUnit)),
                sourcePer,
                piecesPerCase,
              },
            ],
          };
          const bucket = buckets.get(lineDateId) ?? [];
          bucket.push(row);
          buckets.set(lineDateId, bucket);
        }
      }
    }
  }

  const orders = [...buckets.entries()]
    .filter(([, lines]) => lines.length > 0)
    .map(([dateId, lines]) => {
      const date = parseDeliveryDateId(dateId) ?? upcomingWednesday(today);
      return {
        id: `aggregate-${dateId}`,
        deliveryDateId: dateId,
        appliesToDateIds:
          !input.assignDateId && announcedDateIds.length > 1
            ? announcedDateIds
            : [dateId],
        deliveryLabel: formatExpectedDelivery(date),
        phase: "open" as const,
        lines,
        sentDistributors: [],
        sentGroups: [],
      };
    });

  return {
    orders,
    dateIds: uniqueWednesdayIds([
      ...announcedDateIds,
      ...orders.map((order) => order.deliveryDateId),
    ]),
  };
}

/** One Order List per chip date; lines from days in the same week are summed. */
export function mergeDemandByDate(orders: DemandOrder[]): DemandOrder[] {
  const byDate = new Map<
    string,
    { order: DemandOrder; lineIndex: Map<string, number> }
  >();
  for (const order of orders) {
    const entry = byDate.get(order.deliveryDateId);
    if (!entry) {
      const lineIndex = new Map<string, number>();
      order.lines.forEach((line, position) => {
        if (!lineIndex.has(line.id)) lineIndex.set(line.id, position);
      });
      byDate.set(order.deliveryDateId, {
        order: { ...order, lines: [...order.lines] },
        lineIndex,
      });
      continue;
    }
    const existing = entry.order;
    for (const line of order.lines) {
      const index = entry.lineIndex.get(line.id);
      if (index === undefined) {
        entry.lineIndex.set(line.id, existing.lines.length);
        existing.lines.push(line);
        continue;
      }
      const current = existing.lines[index];
      existing.lines[index] = {
        ...current,
        custOrderTotal: current.custOrderTotal + line.custOrderTotal,
        suggestedQty: current.suggestedQty + line.suggestedQty,
      };
    }
  }
  return [...byDate.values()].map((entry) => entry.order);
}

/**
 * Swap in freshly loaded lines for one chip date. A batch already sent to some
 * distributors keeps that progress so Review and Cancel still work.
 */
export function replaceDemandForDate(
  current: DemandOrder[],
  dateId: string,
  fresh: DemandOrder[],
): DemandOrder[] {
  const previous = current.find((order) => order.deliveryDateId === dateId);
  const others = current.filter((order) => order.deliveryDateId !== dateId);
  const next = fresh.map((order) =>
    previous && order.id === previous.id
      ? {
          ...order,
          phase: previous.phase,
          sentDistributors: previous.sentDistributors,
          sentGroups: previous.sentGroups,
        }
      : order,
  );
  if (
    previous &&
    previous.sentGroups.length > 0 &&
    !next.some((order) => order.id === previous.id)
  ) {
    next.push({ ...previous, lines: [] });
  }
  return [...others, ...next];
}

export function demandDateIds(order: DemandOrder) {
  return order.appliesToDateIds.length > 0
    ? order.appliesToDateIds
    : [order.deliveryDateId];
}

export function demandVisibleOnDate(order: DemandOrder, dateId: string) {
  return demandDateIds(order).includes(dateId);
}

export function demandOrdersForDate(orders: DemandOrder[], dateId: string) {
  return orders.filter((order) => demandVisibleOnDate(order, dateId));
}

/**
 * Replace Order List lines with the latest aggregate-demand.
 * A batch still open in review keeps the sources already sent, so Cancel
 * can void those distributor orders after the customer lines are gone.
 */
export function applyAggregateDemandSnapshot(
  current: DemandOrder[],
  fresh: DemandOrder[],
  activeId: string | null,
  sent?: { key: string; group: ReviewGroup },
): DemandOrder[] {
  if (!activeId) return fresh;
  const previous = current.find((order) => order.id === activeId);
  const sentDistributors = previous
    ? previous.sentDistributors.includes(sent?.key ?? "")
      ? previous.sentDistributors
      : sent
        ? [...previous.sentDistributors, sent.key]
        : previous.sentDistributors
    : sent
      ? [sent.key]
      : [];
  const sentGroups = sent
    ? [
        ...(previous?.sentGroups.filter(
          (entry) => reviewGroupKey(entry) !== sent.key,
        ) ?? []),
        sent.group,
      ]
    : (previous?.sentGroups ?? []);

  if (sentDistributors.length === 0 && sentGroups.length === 0) return fresh;

  const decorate = (order: DemandOrder): DemandOrder =>
    order.id === activeId
      ? {
          ...order,
          phase: "partial",
          sentDistributors,
          sentGroups,
        }
      : order;

  if (fresh.some((order) => order.id === activeId)) {
    return fresh.map(decorate);
  }
  if (!previous) return fresh;
  return [...fresh, decorate({ ...previous, lines: [] })];
}

export function previewRowsForOrder(order: DemandOrder): PreviewRow[] {
  return order.lines.map((line) => {
    const option = line.options[0];
    const sourcedByCase = option?.sourcePer === "Case";
    return {
      id: line.id,
      itemName: line.itemName,
      custOrderTotal: line.custOrderTotal,
      inStock: line.inStock,
      qtyReceiving: line.qtyReceiving,
      dateReceivingBy: line.dateReceivingBy,
      casePrice: sourcedByCase ? option.price : undefined,
      piecesPerCase: sourcedByCase ? option.piecesPerCase : undefined,
    };
  });
}

/** Stable id for one source order inside a customer batch. */
export function reviewGroupKey(group: { distributor: string; source: string }) {
  return `${group.distributor}::${group.source}`;
}

export function buildReviewGroups(
  rows: WorkingOrderRow[],
  emailForDistributor: (name: string) => string,
): ReviewGroup[] {
  const map = new Map<string, ReviewGroup>();

  for (const row of rows) {
    if (row.quantity <= 0) continue;
    const option = row.options[0];
    if (!option) continue;

    const lineTotal = option.price * row.quantity;
    const line: ReviewLine = {
      itemName: row.itemName,
      source: option.source,
      quantity: row.quantity,
      price: option.price,
      unit: option.unit,
      lineTotal,
      sku: row.sku,
      productId: row.productId,
    };

    const key = reviewGroupKey(option);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        distributor: option.distributor,
        distributorId: option.distributorId,
        source: option.source,
        email: emailForDistributor(option.distributor),
        items: [line],
        itemCount: 1,
        totalPrice: lineTotal,
      });
      continue;
    }

    existing.items.push(line);
    existing.totalPrice += lineTotal;
  }

  return Array.from(map.values()).map((group) => ({
    ...group,
    itemCount: group.items.length,
  }));
}

export function categorySections(rows: WorkingOrderRow[]) {
  const order: string[] = [];
  const groups = new Map<string, WorkingOrderRow[]>();
  for (const row of rows) {
    const category = row.category.trim() || "Other";
    if (!groups.has(category)) {
      groups.set(category, []);
      order.push(category);
    }
    groups.get(category)!.push(row);
  }
  return order.map((category) => ({
    category,
    rows: groups.get(category) ?? [],
  }));
}
