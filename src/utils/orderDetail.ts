import {
  centsToDollars,
  orderModelId,
  type ApiOrder,
  type ApiOrderItem,
  type ApiUnavailableOrderItem,
} from "@/lib/api";
import type { UnavailableOrderItem } from "@/types/unavailableProduct";
import { calendarDayPart, parseApiDate } from "@/utils/deliveryCalendar";
import { publicCode } from "@/utils/entityIds";
import { normalizeUnavailableReason } from "@/utils/unavailableProducts";

export type OrderDetailItem = {
  name: string;
  /** Catalog source / farm name for this line. */
  sourceName: string;
  qty: number;
  unit: string;
  unitPrice: number;
};

/** Fields the order detail side panel renders. */
export type OrderDetail = {
  id: string;
  customerName: string;
  orderDate: string;
  deliveryDate: string;
  items: OrderDetailItem[];
  unavailableItems: UnavailableOrderItem[];
  total: number;
  packerAssigned?: string;
  coolerIds?: string[];
  packingNotes?: string;
  /** Customer's delivery instructions (client note). */
  customerNotes?: string;
  /** Cooler temperature recorded at delivery, in °F. */
  temperature?: number;
  /** Milk bottles recorded at cooler pickup. */
  returnedBottles?: number;
  /** Bottle credit applied as a discount, in dollars. */
  bottleCreditApplied?: number;
  /** Merchandise subtotal before bottle credit, in dollars. */
  subtotal?: number;
  address: string;
  apt: string;
  city: string;
  state: string;
  zip: string;
};

export function currency(value: number) {
  return `$${value.toFixed(2)}`;
}

export function display(value?: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "N/A";
}

export function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function readNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Cooler temperature from the order payload, in °F. */
export function readOrderTemperature(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  return (
    readNumber(order.temperature) ??
    readNumber(raw.deliveryTemperature) ??
    readNumber(raw.coolerTemperature)
  );
}

export function formatTemperature(value?: number) {
  if (value === undefined || !Number.isFinite(value)) return "";
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${rounded}°F`;
}

export function asRecord(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/** Calendar days (incl. midnight-UTC day values) read as local noon, as before. */
function parseFlexibleDate(value: string) {
  const day = calendarDayPart(value);
  if (day) return new Date(`${day}T12:00:00`);
  return parseApiDate(value) ?? new Date(Number.NaN);
}

export function formatOrderStamp(value: string) {
  const date = parseFlexibleDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDeliveryBadge(value: string) {
  const date = parseFlexibleDate(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const weekday = date.toLocaleDateString("en-US", { weekday: "long" });
  return `${datePart}, ${weekday}`;
}

function unavailableLinePrice(record: ApiUnavailableOrderItem) {
  const raw = record as ApiUnavailableOrderItem & Record<string, unknown>;
  const priceCents = readNumber(raw.price);
  if (priceCents != null) return centsToDollars(priceCents);
  return readNumber(record.unitPrice) ?? 0;
}

export function orderUnavailableItems(order: ApiOrder): UnavailableOrderItem[] {
  const raw = order as ApiOrder & Record<string, unknown>;
  const rows =
    order.unavailableItems ??
    order.unavailable_items ??
    (Array.isArray(raw.unavailableItems)
      ? (raw.unavailableItems as ApiUnavailableOrderItem[])
      : undefined);
  const list = Array.isArray(rows) ? rows : [];
  return list.map((line) => {
    const record = line as ApiUnavailableOrderItem & Record<string, unknown>;
    return {
      name:
        readString(record.name) ||
        readString(record.itemName) ||
        publicCode(line.productId) ||
        "N/A",
      qty:
        readNumber(record.requestedQuantity) ??
        readNumber(record.quantity) ??
        0,
      unit: readString(record.unit) || "Each",
      unitPrice: unavailableLinePrice(line),
      reason: normalizeUnavailableReason(readString(record.reason)),
    };
  });
}

/** Source name of an order line; the API may send it flat or nested. */
export function readSourceName(record: Record<string, unknown>) {
  const nested = asRecord(record.source);
  return (
    readString(record.sourceName) ||
    readString(record.source_name) ||
    readString(nested?.name) ||
    (typeof record.source === "string" ? record.source.trim() : "")
  );
}

export function orderLineItems(order: ApiOrder): OrderDetailItem[] {
  return (order.items ?? []).map((line) => {
    const record = line as ApiOrderItem & Record<string, unknown>;
    const priceCents = readNumber(record.price);
    return {
      name:
        readString(record.name) ||
        readString(record.itemName) ||
        publicCode(line.productId) ||
        "N/A",
      sourceName: readSourceName(record),
      qty: readNumber(record.quantity) ?? 0,
      unit: readString(record.unit) || "Each",
      unitPrice:
        priceCents != null
          ? centsToDollars(priceCents)
          : (readNumber(record.unitPrice) ?? 0),
    };
  });
}

export function orderTotalDollars(order: ApiOrder, lines: OrderDetailItem[]) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const totalPriceCents = readNumber(raw.totalPrice);
  if (totalPriceCents != null) return centsToDollars(totalPriceCents);
  const dollarTotal =
    readNumber(raw.total) ??
    readNumber(raw.totalAmount) ??
    readNumber(raw.amount);
  if (dollarTotal != null) return dollarTotal;
  return lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
}

export function readBottleCreditAppliedCents(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  return (
    readNumber(order.bottleCreditAppliedCents) ??
    readNumber(order.bottle_credit_applied_cents) ??
    readNumber(raw.bottleCreditAppliedCents) ??
    readNumber(raw.bottle_credit_applied_cents) ??
    0
  );
}

export function readReturnedBottles(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  return (
    readNumber(order.returnedBottles) ??
    readNumber(order.returned_bottles) ??
    readNumber(raw.returnedBottles) ??
    readNumber(raw.returned_bottles)
  );
}

export function orderAmountDueDollars(
  order: ApiOrder,
  lines: OrderDetailItem[],
) {
  const subtotal = orderTotalDollars(order, lines);
  const credit = centsToDollars(readBottleCreditAppliedCents(order));
  return Math.max(0, subtotal - credit);
}

function orderCustomerRecord(order: ApiOrder) {
  const raw = order as ApiOrder & { customer?: unknown; user?: unknown };
  const users = order.users;
  if (Array.isArray(users)) {
    const match = users.find(
      (entry) => entry?.id && entry.id === order.customerId,
    );
    return asRecord(match ?? users[0]);
  }
  return asRecord(users) ?? asRecord(raw.customer) ?? asRecord(raw.user);
}

export function readOrderCustomer(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const customer = orderCustomerRecord(order);
  const name =
    readString(raw.customerName) ||
    [readString(customer?.firstName), readString(customer?.lastName)]
      .filter(Boolean)
      .join(" ") ||
    readString(customer?.name) ||
    readString(customer?.email) ||
    "N/A";
  return {
    name,
    address:
      readString(customer?.address) ||
      readString(raw.address) ||
      readString(raw.deliveryAddress),
    apt: readString(customer?.aptUnit) || readString(customer?.apt),
    city: readString(customer?.city),
    state: readString(customer?.state),
    zip:
      readString(customer?.zipCode) ||
      readString(customer?.zip) ||
      readString(raw.zipCode) ||
      readString(raw.zip),
  };
}

export function readPackingDraft(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const draft =
    order.packingDraft ??
    order.packing_draft ??
    raw.packingDraft ??
    raw.packing_draft;
  const record = asRecord(draft);
  const items = Array.isArray(record?.items) ? record.items : [];
  return {
    items: items.flatMap((entry) => {
      const row = asRecord(entry);
      const productId = readString(row?.productId);
      const picks = Array.isArray(row?.picks) ? row.picks : [];
      if (!productId) return [];
      return [
        {
          productId,
          picks: picks.flatMap((pick) => {
            const pickRow = asRecord(pick);
            const inventoryRecordId = readString(pickRow?.inventoryRecordId);
            const quantity = readNumber(pickRow?.quantity) ?? 0;
            if (!inventoryRecordId || quantity <= 0) return [];
            return [{ inventoryRecordId, quantity }];
          }),
        },
      ];
    }),
  };
}

/** Public cooler codes for every cooler on the order; items can be split across coolers. */
export function readPackingNotes(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  return (
    readString(order.packingNotes) ||
    readString(order.packing_notes) ||
    readString(raw.packingNotes) ||
    readString(raw.packing_notes) ||
    ""
  );
}

/** Customer's delivery instructions. API: `customerNotes`, mirrored as `deliveryNotes`. */
export function readCustomerNotes(order: ApiOrder) {
  return (
    readString(order.customerNotes) ||
    readString(order.customer_notes) ||
    readString(order.deliveryNotes) ||
    readString(order.delivery_notes) ||
    ""
  );
}

export function readOrderCoolerIds(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const ids: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string") {
      const code = publicCode(value);
      if (code) ids.push(code);
      return;
    }
    const record = asRecord(value);
    if (!record) return;
    const code = publicCode(
      readString(record.coolerCode),
      readString(record.code),
      readString(record.id),
    );
    if (code) ids.push(code);
  };
  push(raw.cooler);
  if (Array.isArray(raw.coolers)) raw.coolers.forEach(push);
  if (Array.isArray(raw.coolerIds)) raw.coolerIds.forEach(push);
  push(order.coolerCode);
  push(raw.coolerCode);
  push(order.coolerId);
  return [...new Set(ids)];
}

/** Panel fields from GET /orders/:id. Callers fill in `packerAssigned`. */
export function orderDetailFromApi(
  order: ApiOrder,
  fallbackId: string,
): OrderDetail {
  const lines = orderLineItems(order);
  const unavailableItems = orderUnavailableItems(order);
  const customer = readOrderCustomer(order);
  const coolerIds = readOrderCoolerIds(order);
  const packingNotes = readPackingNotes(order);
  return {
    id: orderModelId(order, fallbackId),
    customerName: customer.name,
    orderDate: order.createdAt ? formatOrderStamp(order.createdAt) : "",
    deliveryDate: order.deliveryDate
      ? formatDeliveryBadge(order.deliveryDate)
      : "",
    items: lines,
    unavailableItems,
    total: orderAmountDueDollars(order, lines),
    subtotal: orderTotalDollars(order, lines),
    bottleCreditApplied: centsToDollars(readBottleCreditAppliedCents(order)),
    returnedBottles: readReturnedBottles(order),
    coolerIds: coolerIds.length ? coolerIds : undefined,
    packingNotes: packingNotes || undefined,
    customerNotes: readCustomerNotes(order) || undefined,
    temperature: readOrderTemperature(order),
    address: customer.address,
    apt: customer.apt,
    city: customer.city,
    state: customer.state,
    zip: customer.zip,
  };
}
