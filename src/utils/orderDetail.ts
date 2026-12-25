import {
  centsToDollars,
  orderModelId,
  type ApiOrder,
  type ApiOrderItem,
  type ApiUnavailableOrderItem,
} from "@/lib/api";
import type { UnavailableOrderItem } from "@/types/unavailableProduct";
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
  /** Cooler temperature recorded at delivery, in °F. */
  temperature?: number;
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

function parseFlexibleDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00`);
  }
  return new Date(value);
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

export function orderUnavailableItems(
  order: ApiOrder,
): UnavailableOrderItem[] {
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

function readSourceName(record: Record<string, unknown>) {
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

function orderCustomerRecord(order: ApiOrder) {
  const raw = order as ApiOrder & { customer?: unknown; user?: unknown };
  const users = order.users;
  if (Array.isArray(users)) {
    const match = users.find((entry) => entry?.id && entry.id === order.customerId);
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
    total: orderTotalDollars(order, lines),
    coolerIds: coolerIds.length ? coolerIds : undefined,
    packingNotes: packingNotes || undefined,
    temperature: readOrderTemperature(order),
    address: customer.address,
    apt: customer.apt,
    city: customer.city,
    state: customer.state,
    zip: customer.zip,
  };
}
