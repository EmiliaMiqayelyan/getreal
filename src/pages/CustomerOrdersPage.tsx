import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Truck,
} from "lucide-react";

import { Header } from "@/components/layout/AdminHeader";
import { DeliveryDateCalendar } from "@/components/orders/DeliveryDateCalendar";
import { OrderDetailPanel } from "@/components/orders/OrderDetailPanel";
import {
  DateNavButton,
  CalendarIcon,
  DATE_NAV_GROUP,
} from "@/components/shared/DateNavButton";
import {
  DeliveryDateChip,
  DATE_CHIP_ROW,
  DATE_CHIP_SCROLL,
} from "@/components/shared/DeliveryDateChip";
import { ExportButton } from "@/components/shared/ExportButton";
import { LocationHover } from "@/components/shared/LocationHover";
import { AppLoader } from "@/components/ui/AppLoader";
import { IdPill } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { usePackingHandoff } from "@/context/PackingHandoffContext";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePagedList } from "@/hooks/usePagedList";
import { useWeekChipWindow } from "@/hooks/useWeekChipWindow";
import {
  collectPaginated,
  downloadListExport,
  isApiConfigured,
  orderRecordId,
  ordersApi,
  type ApiOrder,
} from "@/lib/api";
import type { OrderStatus } from "@/lib/api/orders";
import type { ExportRequest } from "@/types/export";
import type { PackingHandoffUpdate } from "@/types/packing";
import { cn } from "@/utils/cn";
import { downloadCsvFile, exportFilename } from "@/utils/csvExport";
import {
  deliveryDateIdFromValue,
  parseApiDate,
  customerDeliveryDateId,
  isCustomerDeliveryDateId,
  shiftCustomerDeliveryDateId,
  upcomingCustomerDeliveryDate,
  CUSTOMER_DELIVERY_WEEKDAYS,
  parseDeliveryDateId,
  earliestCarouselChipId,
  toDeliveryDateId,
} from "@/utils/deliveryCalendar";
import {
  currency,
  display,
  formatOrderStamp,
  formatTemperature,
  orderAmountDueDollars,
  orderDetailFromApi,
  orderLineItems,
  readOrderCustomer,
  readString,
  type OrderDetailItem,
} from "@/utils/orderDetail";
import type { UnavailableOrderItem } from "@/types/unavailableProduct";

const ORANGE = "#F57850";

type TimelineStepKey =
  "requested" | "packing" | "onRoute" | "delivered" | "coolerPickup" | "return";

type TimelineStep = {
  key: TimelineStepKey;
  shortLabel?: string;
  person?: string;
  at?: string;
  done: boolean;
  final?: boolean;
};

type CustomerOrderRow = {
  id: string;
  /** UUID required by PATCH /orders/:id/status. */
  recordId?: string;
  customerName: string;
  itemCount: number;
  address: string;
  apt: string;
  city: string;
  state: string;
  zip: string;
  orderDate: string;
  deliveryDate: string;
  /** Local calendar day, `YYYY-MM-DD`, used to filter the list. */
  deliveryDateId: string;
  deliveryLabel: string;
  paymentStatus: string;
  status?: string;
  total: number;
  items: OrderDetailItem[];
  unavailableItems: UnavailableOrderItem[];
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
  steps: TimelineStep[];
};

type CompletedOrder = {
  id: string;
  /** UUID for GET /orders/:id when the row is opened. */
  recordId?: string;
  customer: string;
  address: string;
  zip: string;
  orderDate: string;
  delivered: string;
  /** Epoch ms of `delivered`, used for the default newest-first order. */
  deliveredAt?: number;
  items: number;
  total: number;
  day: string;
  week: string;
  /** API status is a finished order (`completed`). */
  finished?: boolean;
  /** Same shape as an active row so the detail panel can open from this tab. */
  detail: CustomerOrderRow;
};

const STEPS_META: { key: TimelineStepKey; header: string }[] = [
  { key: "requested", header: "Requested" },
  { key: "packing", header: "Packing" },
  { key: "onRoute", header: "On Route" },
  { key: "delivered", header: "Delivered" },
  { key: "coolerPickup", header: "Cooler Pickup" },
  { key: "return", header: "Return" },
];

const STEP_API_STATUS: Record<TimelineStepKey, OrderStatus> = {
  requested: "requested",
  packing: "packing",
  onRoute: "on_route",
  delivered: "delivered",
  coolerPickup: "cooler_pickup",
  return: "return",
};

const ORDER_STATUS_DONE_COUNT: Record<string, number> = {
  requested: 1,
  packing: 2,
  cooler_ready: 2,
  loaded: 2,
  on_route: 3,
  delivered: 4,
  cooler_pickup: 5,
  return: 6,
  cancelled: 0,
};

type StatusDirection = "previous" | "next";

function stepHeader(stepKey: TimelineStepKey) {
  return STEPS_META.find((step) => step.key === stepKey)?.header ?? stepKey;
}

/** Compact labels used on the Change Status popup buttons. */
function statusMenuLabel(stepKey: TimelineStepKey) {
  return stepKey === "coolerPickup" ? "Pickup" : stepHeader(stepKey);
}

function orderProgressIndex(steps: { done: boolean }[], status?: string) {
  if (status && status in ORDER_STATUS_DONE_COUNT) {
    return ORDER_STATUS_DONE_COUNT[status] - 1;
  }
  let index = -1;
  steps.forEach((step, stepIndex) => {
    if (step.done) index = stepIndex;
  });
  return index;
}

/** Only the immediate next step is a legal status change. */
function statusMoveHint(
  targetKey: TimelineStepKey,
  steps: { done: boolean }[],
  status?: string,
) {
  const currentIndex = orderProgressIndex(steps, status);
  const next = STEPS_META[currentIndex + 1] ?? null;
  if (!next) return "This order is already at the last status.";
  if (targetKey === next.key) return null;
  const targetIndex = STEPS_META.findIndex((step) => step.key === targetKey);
  if (targetIndex > currentIndex + 1) {
    return `You can't skip a status. Move to ${next.header} first.`;
  }
  return `You can only move to the next status (${next.header}).`;
}

/** Temporary seed - one line item sample. */

function applyPackingHandoff(
  order: CustomerOrderRow,
  packing?: PackingHandoffUpdate,
): CustomerOrderRow {
  if (!packing) return order;

  const readyAt = packing.coolerReadyAt ?? packing.packedAt;

  const steps = order.steps.map((step) => {
    if (step.key !== "packing" || !readyAt) return step;
    return {
      ...step,
      done: true,
      person: packing.packerName || step.person,
      shortLabel: packing.packerName?.split(" ")[0] || step.shortLabel,
      at: readyAt ? formatOrderStamp(readyAt) : step.at,
    };
  });

  return {
    ...order,
    coolerIds: packing.coolerIds.length ? packing.coolerIds : order.coolerIds,
    packingNotes: packing.packingNotes?.trim()
      ? packing.packingNotes
      : order.packingNotes,
    packerAssigned: packing.packerName || order.packerAssigned,
    steps,
  };
}

/** Temporary seed - one active order and one completed order. */
const ACTIVE_ORDERS: CustomerOrderRow[] = [];

const COMPLETED_ORDERS: CompletedOrder[] = [];

const ACTIVE_ORDER_COLUMNS =
  "grid grid-cols-[160px_repeat(6,minmax(0,1fr))] items-center gap-x-4 px-4";
const COMPLETED_ORDER_COLUMNS =
  "grid grid-cols-[112px_minmax(0,1fr)_minmax(0,1.6fr)_90px_minmax(0,1fr)_minmax(0,1fr)_70px_90px] items-center gap-x-4 px-4";

function mapApiOrderToActive(
  order: ApiOrder,
  fallbackId: string,
): CustomerOrderRow {
  const doneCount = ORDER_STATUS_DONE_COUNT[order.status ?? "requested"] ?? 1;
  const detail = orderDetailFromApi(order, fallbackId);
  const steps = STEPS_META.map((meta, index) => {
    const done = index < doneCount;
    return {
      key: meta.key,
      done,
      final: meta.key === "return" && done,
      at: done ? timestampForStep(order, meta.key) : undefined,
    };
  });
  return {
    ...detail,
    recordId: orderRecordId(order),
    itemCount: order.items?.length ?? 0,
    deliveryDateId: customerDeliveryDateId(
      deliveryDateIdFromValue(order.deliveryDate),
    ),
    deliveryLabel: detail.deliveryDate,
    paymentStatus: readPaymentLabel(order),
    status: order.status,
    packerAssigned: order.packerId ?? undefined,
    steps,
  };
}

/** Status values GET /orders accepts for orders that belong on the Completed tab. */
const COMPLETED_ORDER_QUERY_STATUSES = [
  "delivered",
  "cooler_pickup",
  "return",
  "archived",
] as const;

function isCompletedOrderStatus(status?: string) {
  const value = (status ?? "").trim().toLowerCase();
  return (
    value === "completed" ||
    value === "complete" ||
    (COMPLETED_ORDER_QUERY_STATUSES as readonly string[]).includes(value)
  );
}

function isClosedOrderStatus(status?: string) {
  const value = (status ?? "").trim().toLowerCase();
  return (
    value === "return" ||
    value === "archived" ||
    value === "cancelled" ||
    value === "completed" ||
    value === "complete"
  );
}

async function loadCompletedStandardOrders() {
  const pages = await Promise.all(
    COMPLETED_ORDER_QUERY_STATUSES.map((status) =>
      collectPaginated((page, limit) =>
        ordersApi.list({ page, limit, type: "standard", status, fresh: true }),
      ),
    ),
  );
  return pages.flat();
}

function readPaymentLabel(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  return readString(order.paymentStatus) || readString(raw.payment) || "N/A";
}

function timestampForStep(order: ApiOrder, key: TimelineStepKey) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const value = (() => {
    switch (key) {
      case "requested":
        return order.createdAt;
      case "packing":
        return order.coolerReadyAt || order.packingStartedAt;
      case "onRoute":
        return readString(raw.onRouteAt) || readString(order.loadedAt);
      case "delivered":
        return readString(order.deliveredAt) || readString(raw.deliveredAt);
      case "coolerPickup":
        return (
          readString(raw.coolerPickedUpAt) || readString(raw.coolerPickupAt)
        );
      case "return":
        return readString(raw.returnedAt);
      default:
        return "";
    }
  })();
  return value ? formatOrderStamp(value) : undefined;
}

function responseLooksLikeOrder(order: ApiOrder | null | undefined) {
  return Boolean(order && (order.id || order.status || order.orderCode));
}

function stepsForStatus(
  order: CustomerOrderRow,
  doneCount: number,
  source?: ApiOrder | null,
  stamp?: string,
): TimelineStep[] {
  return STEPS_META.map((meta, index) => {
    const previous = order.steps.find((step) => step.key === meta.key);
    const done = index < doneCount;
    const fromServer =
      source && done ? timestampForStep(source, meta.key) : undefined;
    const at = done
      ? fromServer ||
        previous?.at ||
        (index === doneCount - 1
          ? stamp || formatOrderStamp(new Date().toISOString())
          : undefined)
      : undefined;
    return {
      key: meta.key,
      done,
      final: meta.key === "return" && done,
      at,
      person: done ? previous?.person : undefined,
      shortLabel: done ? previous?.shortLabel : undefined,
    };
  });
}

function applySavedOrder(
  order: CustomerOrderRow,
  saved: ApiOrder | null,
  apiStatus: OrderStatus,
  doneCount: number,
  stamp?: string,
  temperature?: number,
  returnedBottles?: number,
): CustomerOrderRow {
  const requestedCount = ORDER_STATUS_DONE_COUNT[apiStatus] ?? doneCount;
  const savedCount =
    saved?.status && saved.status in ORDER_STATUS_DONE_COUNT
      ? ORDER_STATUS_DONE_COUNT[saved.status]
      : 0;
  const status =
    savedCount >= requestedCount ? (saved?.status ?? apiStatus) : apiStatus;
  const steps = stepsForStatus(
    order,
    Math.max(requestedCount, savedCount, doneCount),
    saved,
    stamp,
  );
  const recordedTemperature = temperature ?? order.temperature;
  const recordedBottles = returnedBottles ?? order.returnedBottles;
  if (!responseLooksLikeOrder(saved) || !saved) {
    return {
      ...order,
      status,
      steps,
      temperature: recordedTemperature,
      returnedBottles: recordedBottles,
    };
  }
  const mapped = mapApiOrderToActive(saved, order.id);
  return {
    ...order,
    status,
    paymentStatus:
      mapped.paymentStatus !== "N/A"
        ? mapped.paymentStatus
        : order.paymentStatus,
    orderDate: mapped.orderDate || order.orderDate,
    deliveryDate: mapped.deliveryDate || order.deliveryDate,
    deliveryDateId: mapped.deliveryDateId || order.deliveryDateId,
    deliveryLabel: mapped.deliveryLabel || order.deliveryLabel,
    packerAssigned: mapped.packerAssigned || order.packerAssigned,
    coolerIds: mapped.coolerIds?.length ? mapped.coolerIds : order.coolerIds,
    items: mapped.items.length ? mapped.items : order.items,
    unavailableItems:
      mapped.unavailableItems.length > 0
        ? mapped.unavailableItems
        : order.unavailableItems,
    itemCount: mapped.items.length ? mapped.itemCount : order.itemCount,
    total: mapped.total || order.total,
    temperature: mapped.temperature ?? recordedTemperature,
    returnedBottles:
      mapped.returnedBottles ?? recordedBottles ?? order.returnedBottles,
    bottleCreditApplied:
      mapped.bottleCreditApplied ?? order.bottleCreditApplied,
    steps,
  };
}

function weekAndDay(value: string) {
  const date = parseApiDate(value);
  if (!date) {
    return { week: "N/A", day: value || "N/A" };
  }
  const start = new Date(date);
  const weekday = start.getDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  start.setDate(start.getDate() + mondayOffset);
  const week = `Week of ${start.getMonth() + 1}/${start.getDate()}/${start.getFullYear()}`;
  const day = date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "numeric",
    day: "numeric",
    year: "numeric",
  });
  return { week, day };
}

function mapApiOrderToCompleted(
  order: ApiOrder,
  index: number,
): CompletedOrder {
  const raw = order as ApiOrder & Record<string, unknown>;
  const customer = readOrderCustomer(order);
  const address = [
    customer.address,
    customer.apt,
    customer.city,
    customer.state,
  ]
    .filter(Boolean)
    .join(", ");
  const zip = customer.zip;
  const lines = orderLineItems(order);
  const orderDateRaw = readString(order.createdAt) || readString(raw.orderDate);
  const deliveredRaw =
    readString(order.deliveryDate) ||
    readString(raw.deliveredAt) ||
    readString(order.updatedAt) ||
    orderDateRaw;
  const grouped = weekAndDay(deliveredRaw);
  const detail = mapApiOrderToActive(order, `API-CO-${index + 1}`);

  return {
    id: detail.id,
    recordId: detail.recordId,
    customer: customer.name,
    address,
    zip,
    orderDate: orderDateRaw ? formatOrderStamp(orderDateRaw) : "",
    delivered: deliveredRaw ? formatOrderStamp(deliveredRaw) : "",
    deliveredAt: parseApiDate(deliveredRaw)?.getTime(),
    items: order.items?.length ?? 0,
    total: orderAmountDueDollars(order, lines),
    day: grouped.day,
    week: grouped.week,
    finished: isCompletedOrderStatus(order.status),
    detail,
  };
}

function completedDataset(orders: CompletedOrder[], fromApi: boolean) {
  if (!fromApi) return orders;
  return orders.filter((order) => order.finished !== false);
}

function filterActiveOrders(
  orders: CustomerOrderRow[],
  search: string,
  statusFilter: string,
  deliveryDateId = "",
) {
  const q = search.trim().toLowerCase();
  return orders.filter((order) => {
    if (isClosedOrderStatus(order.status)) return false;
    const matchesSearch =
      !q ||
      order.customerName.toLowerCase().includes(q) ||
      order.id.toLowerCase().includes(q);
    const doneCount = order.steps.filter((step) => step.done).length;
    const matchesStatus =
      !statusFilter ||
      (statusFilter === "requested" && doneCount === 1) ||
      (statusFilter === "packing" && doneCount === 2) ||
      (statusFilter === "onRoute" && doneCount === 3) ||
      (statusFilter === "delivered" && doneCount === 4) ||
      (statusFilter === "coolerPickup" && doneCount === 5);
    const matchesDate =
      !deliveryDateId || order.deliveryDateId === deliveryDateId;
    return matchesSearch && matchesStatus && matchesDate;
  });
}

function filterCompletedOrders(
  orders: CompletedOrder[],
  search: string,
  zipFilter: string,
  sortBy: string,
) {
  const q = search.trim().toLowerCase();
  let next = orders.filter(
    (order) =>
      (!q ||
        order.customer.toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q) ||
        order.zip.includes(q)) &&
      (!zipFilter || order.zip === zipFilter),
  );

  if (sortBy === "total") {
    next = [...next].sort((a, b) => b.total - a.total);
  } else if (sortBy === "customer") {
    next = [...next].sort((a, b) => a.customer.localeCompare(b.customer));
  } else {
    // Default: newest delivery first, so week/day groups come out in date
    // order rather than in the order the status lists were fetched.
    next = [...next].sort(
      (a, b) => (b.deliveredAt ?? 0) - (a.deliveredAt ?? 0),
    );
  }

  return next;
}

function stepExportValue(step: TimelineStep | undefined) {
  if (!step?.done) return "—";
  const label = [step.shortLabel, step.at].filter(Boolean).join(", ");
  return label || "Done";
}

const ACTIVE_ORDER_EXPORT_HEADERS = [
  "Customer",
  "Customer Order ID",
  "Status",
  "Address",
  "Apt",
  "City",
  "State",
  "Zip",
  "Order Date",
  "Delivery Date",
  "Payment",
  "Items",
  "Item Count",
  "Total",
  ...STEPS_META.map((step) => step.header),
] as const;

const COMPLETED_ORDER_EXPORT_HEADERS = [
  "Week",
  "Day",
  "Customer Order ID",
  "Customer",
  "Address",
  "Zip Code",
  "Order Date",
  "Delivered",
  "Items",
  "Item Count",
  "Total",
] as const;

function formatOrderItems(items: OrderDetailItem[]) {
  if (!items.length) return "—";
  return items
    .map((item) => {
      const qty = item.qty > 0 ? `${item.qty}x ` : "";
      const unit = item.unit?.trim() ? ` (${item.unit})` : "";
      return `${qty}${item.name || "Item"}${unit}`;
    })
    .join("; ");
}

function downloadActiveOrdersCsv(orders: CustomerOrderRow[], filename: string) {
  downloadCsvFile(filename, [
    [...ACTIVE_ORDER_EXPORT_HEADERS],
    ...orders.map((order) => [
      order.customerName || "N/A",
      order.id,
      order.status || "N/A",
      order.address || "N/A",
      order.apt || "N/A",
      order.city || "N/A",
      order.state || "N/A",
      order.zip || "N/A",
      order.orderDate || "N/A",
      order.deliveryDate || order.deliveryLabel || "N/A",
      order.paymentStatus || "N/A",
      formatOrderItems(order.items),
      String(order.itemCount),
      currency(order.total),
      ...STEPS_META.map((step) =>
        stepExportValue(order.steps.find((entry) => entry.key === step.key)),
      ),
    ]),
  ]);
}

function downloadCompletedOrdersCsv(
  orders: CompletedOrder[],
  filename: string,
) {
  downloadCsvFile(filename, [
    [...COMPLETED_ORDER_EXPORT_HEADERS],
    ...orders.map((order) => [
      order.week || "N/A",
      order.day || "N/A",
      order.id,
      order.customer || "N/A",
      order.address || "N/A",
      order.zip || "N/A",
      order.orderDate || "N/A",
      order.delivered || "N/A",
      formatOrderItems(order.detail.items),
      String(order.items),
      currency(order.total),
    ]),
  ]);
}

function HoverCard({
  step,
  order,
}: {
  step: TimelineStep;
  order: CustomerOrderRow;
}) {
  if (step.key === "requested") {
    return (
      <div className="w-[260px] rounded-[10px] border border-[#00000014] bg-white p-3 shadow-xl">
        <div className="text-[13px] font-semibold text-[#111118]">Ordered</div>
        <div className="mt-1 text-[12px] text-[#18A34A]">
          {display(step.at)}
        </div>
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-[#111118]">
          <span className="inline-flex size-4 items-center justify-center rounded-full bg-[#F57850] text-[9px] font-semibold text-white">
            {(step.person ?? order.customerName)[0]}
          </span>
          {step.person ?? order.customerName}
        </div>
        <div className="mt-3 space-y-1.5 border-t border-[#00000014] pt-2">
          {order.items.map((item, itemIndex) => (
            <div
              key={`${order.id}-${itemIndex}`}
              className="grid grid-cols-[1fr_24px_56px] gap-2 text-[12px] text-[#111118]"
            >
              <span className="truncate">{item.name}</span>
              <span className="text-center text-[#8A8A8A]">{item.qty}</span>
              <span className="text-right font-medium">
                {currency(item.qty * item.unitPrice)}
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between border-t border-[#00000014] pt-2 text-[12px] font-bold text-[#111118]">
            <span>Order Total</span>
            <span>{currency(order.total)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (step.key === "coolerPickup") {
    return (
      <div className="w-[200px] rounded-[10px] border border-[#00000014] bg-white p-3 shadow-xl">
        <div className="text-[13px] font-semibold text-[#111118]">
          Cooler Pickup
        </div>
        <div className="mt-1 text-[12px] text-[#18A34A]">
          {display(step.at)}
        </div>
        <div className="mt-2 text-[12px]">
          <CoolerIds order={order} />
        </div>
        {order.returnedBottles !== undefined ? (
          <div className="mt-2 text-[12px] text-[#111118]">
            Return Bottles {order.returnedBottles}
          </div>
        ) : null}
      </div>
    );
  }

  const titles: Record<string, string> = {
    packing: "Packed",
    onRoute: "On Route",
    delivered: "Delivered",
    return: "Return",
  };

  return (
    <div className="w-[220px] rounded-[10px] border border-[#00000014] bg-white p-3 shadow-xl">
      <div className="text-[13px] font-semibold text-[#111118]">
        {titles[step.key] ?? step.key}
      </div>
      <div className="mt-1 text-[12px] text-[#18A34A]">{display(step.at)}</div>
      {step.person ? (
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-[#111118]">
          <span className="inline-flex size-4 items-center justify-center rounded-full bg-[#F57850] text-[9px] font-semibold text-white">
            {step.person[0]}
          </span>
          {step.person}
        </div>
      ) : null}
      {step.key === "delivered" && order.temperature !== undefined ? (
        <div className="mt-2 text-[12px] text-[#111118]">
          Temperature {formatTemperature(order.temperature)}
        </div>
      ) : null}
      {step.key === "onRoute" ? (
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#00000014] pt-2 text-[11px]">
          <div>
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
              Street Address
            </div>
            <div className="mt-0.5 text-[#111118]">
              {display(order.address)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
              Apt / Unit
            </div>
            <div className="mt-0.5 text-[#111118]">{display(order.apt)}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
              City
            </div>
            <div className="mt-0.5 text-[#111118]">{display(order.city)}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
              State
            </div>
            <div className="mt-0.5 text-[#111118]">{display(order.state)}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
              Zip
            </div>
            <div className="mt-0.5 text-[#111118]">{display(order.zip)}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function InfoField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
        {label}
      </div>
      <div className="mt-1 text-[13px] text-[#111118]">{children}</div>
    </div>
  );
}

function CoolerIds({ order }: { order: CustomerOrderRow }) {
  const coolers = order.coolerIds ?? [];
  if (!coolers.length) {
    return <span className="text-[#8A8A8A]">N/A</span>;
  }

  return (
    <span className="flex flex-wrap gap-1.5">
      {coolers.map((coolerId) => (
        <IdPill key={coolerId}>{coolerId}</IdPill>
      ))}
    </span>
  );
}

function AddressFields({
  order,
  deliveryDate,
}: {
  order: CustomerOrderRow;
  deliveryDate?: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <InfoField label="Street Address">{display(order.address)}</InfoField>
      <InfoField label="Apt / Unit">{display(order.apt)}</InfoField>
      <InfoField label="City">{display(order.city)}</InfoField>
      <InfoField label="State">{display(order.state)}</InfoField>
      <InfoField label="Zip">{display(order.zip)}</InfoField>
      <InfoField label="Delivery date">
        {display(deliveryDate ?? order.deliveryDate)}
      </InfoField>
    </div>
  );
}

/** Delivered timestamp for the Set to Delivered popup. Never the scheduled day. */
function deliveredModalDate(order: CustomerOrderRow) {
  const delivered = order.steps.find((step) => step.key === "delivered")?.at;
  if (delivered?.trim()) return delivered;
  return formatOrderStamp(new Date().toISOString());
}

const STATUS_SUMMARY: Record<
  TimelineStepKey,
  Record<StatusDirection, string>
> = {
  requested: {
    next: "The order returns to Requested. Packing and every later step are cleared.",
    previous:
      "The order returns to Requested. Packing and every later step are cleared.",
  },
  packing: {
    next: "The order moves into Packing so it can be assigned and loaded into a cooler.",
    previous:
      "The order moves back to Packing. Route, delivery, and return progress are cleared.",
  },
  onRoute: {
    next: "The order goes On Route for delivery to the address below.",
    previous:
      "The order goes back On Route. Delivery, cooler pickup, and return are cleared.",
  },
  delivered: {
    next: "The order is marked Delivered at the address below.",
    previous:
      "The order moves back to Delivered. Cooler pickup and return are cleared.",
  },
  coolerPickup: {
    next: "Cooler pickup is recorded for the coolers on this order.",
    previous:
      "The order moves back to Cooler Pickup. The return step is cleared.",
  },
  return: {
    next: "The cooler return is recorded and this order is complete.",
    previous: "The cooler return is recorded and this order is complete.",
  },
};

function parseTemperatureInput(value: string) {
  const trimmed = value
    .trim()
    .replace(/°?\s*f$/i, "")
    .trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseReturnedBottlesInput(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) return undefined;
  return parsed;
}

const BOTTLE_CREDIT_DOLLARS = 3;

function temperatureInputValue(value?: number) {
  if (value === undefined || !Number.isFinite(value)) return "";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function StatusChangeDetails({
  stepKey,
  order,
  deliveredAt,
  returnedBottles,
}: {
  stepKey: TimelineStepKey;
  order: CustomerOrderRow;
  deliveredAt?: string;
  returnedBottles?: number;
}) {
  if (stepKey === "requested") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <InfoField label="Customer">{display(order.customerName)}</InfoField>
          <InfoField label="Order date">{display(order.orderDate)}</InfoField>
          <InfoField label="Payment">{order.paymentStatus}</InfoField>
          <InfoField label="Items">{order.itemCount}</InfoField>
        </div>
        <div className="space-y-1.5 border-t border-[#00000014] pt-3">
          {order.items.length === 0 ? (
            <div className="text-[13px] text-[#8A8A8A]">No line items</div>
          ) : (
            order.items.map((item, itemIndex) => (
              <div
                key={`${order.id}-${itemIndex}`}
                className="grid grid-cols-[1fr_32px_72px] gap-2 text-[13px] text-[#111118]"
              >
                <span className="truncate">{item.name}</span>
                <span className="text-center text-[#8A8A8A]">{item.qty}</span>
                <span className="text-right font-medium">
                  {currency(item.qty * item.unitPrice)}
                </span>
              </div>
            ))
          )}
          {order.bottleCreditApplied ? (
            <div className="flex items-center justify-between pt-1 text-[13px] text-[#111118]">
              <span>Bottle credit</span>
              <span>-{currency(order.bottleCreditApplied)}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between border-t border-[#00000014] pt-2 text-[13px] font-bold text-[#111118]">
            <span>Order total</span>
            <span>{currency(order.total)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (stepKey === "packing") {
    return (
      <div className="grid grid-cols-2 gap-4">
        <InfoField label="Customer">{display(order.customerName)}</InfoField>
        <InfoField label="Items">{order.itemCount}</InfoField>
        <InfoField label="Packer assigned">
          {display(order.packerAssigned)}
        </InfoField>
        <InfoField label="Delivery date">
          {display(order.deliveryDate)}
        </InfoField>
        <InfoField label="Cooler ID(s)">
          <CoolerIds order={order} />
        </InfoField>
        {order.packingNotes?.trim() ? (
          <div className="col-span-2">
            <InfoField label="Order Note">
              {order.packingNotes.trim()}
            </InfoField>
          </div>
        ) : null}
        {order.customerNotes?.trim() ? (
          <div className="col-span-2">
            <InfoField label="Client Note">
              {order.customerNotes.trim()}
            </InfoField>
          </div>
        ) : null}
      </div>
    );
  }

  if (stepKey === "onRoute") {
    return (
      <div className="space-y-4">
        <InfoField label="Customer">{display(order.customerName)}</InfoField>
        <AddressFields order={order} />
      </div>
    );
  }

  if (stepKey === "delivered") {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <InfoField label="Customer">{display(order.customerName)}</InfoField>
          <InfoField label="Payment">{order.paymentStatus}</InfoField>
        </div>
        <AddressFields
          order={order}
          deliveryDate={deliveredAt || deliveredModalDate(order)}
        />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4">
      <InfoField label="Customer">{display(order.customerName)}</InfoField>
      <InfoField label="Items">{order.itemCount}</InfoField>
      <InfoField label="Delivery date">{display(order.deliveryDate)}</InfoField>
      <InfoField label="Cooler ID(s)">
        <CoolerIds order={order} />
      </InfoField>
      {stepKey === "coolerPickup" &&
      (returnedBottles ?? order.returnedBottles) !== undefined ? (
        <>
          <InfoField label="Return Bottles">
            {returnedBottles ?? order.returnedBottles}
          </InfoField>
          <InfoField label="Bottle credit">
            {currency(
              (returnedBottles ?? order.returnedBottles ?? 0) *
                BOTTLE_CREDIT_DOLLARS,
            )}
          </InfoField>
        </>
      ) : null}
    </div>
  );
}

function StatusChangeModal({
  open,
  direction,
  stepKey,
  order,
  deliveredAt,
  returnedBottles,
  saving,
  onClose,
  onConfirm,
}: {
  open: boolean;
  direction: StatusDirection;
  stepKey: TimelineStepKey;
  order: CustomerOrderRow | null;
  deliveredAt?: string;
  returnedBottles?: number;
  saving: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const header = stepHeader(stepKey);

  return (
    <Modal
      open={open && Boolean(order)}
      title={`${direction === "next" ? "Next" : "Previous"} · ${header}`}
      onClose={onClose}
      size="sm"
      zIndexClass="z-[80]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="ml-3"
            onClick={onConfirm}
            loading={saving}
          >
            {`Set to ${header}`}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[14px] leading-5 text-[#111118]">
        {STATUS_SUMMARY[stepKey][direction]}
      </p>
      {order ? (
        <StatusChangeDetails
          stepKey={stepKey}
          order={order}
          deliveredAt={deliveredAt}
          returnedBottles={returnedBottles}
        />
      ) : null}
    </Modal>
  );
}

function HoverHint({
  text,
  children,
  className,
}: {
  text?: string;
  children: ReactNode;
  className?: string;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  function show() {
    if (!text) return;
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 220;
    setPos({
      top: rect.top - 8,
      left: Math.max(
        12,
        Math.min(
          rect.left + rect.width / 2 - width / 2,
          window.innerWidth - width - 12,
        ),
      ),
    });
    setOpen(true);
  }

  return (
    <span
      ref={anchorRef}
      className={className}
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
      onFocus={show}
      onBlur={() => setOpen(false)}
    >
      {children}
      {text && open
        ? createPortal(
            <div
              role="tooltip"
              className="pointer-events-none fixed z-[120] w-[220px] rounded-[8px] border border-[#00000014] bg-white px-2.5 py-1.5 text-center text-[12px] leading-4 text-[#111118] shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
              style={{
                top: pos.top,
                left: pos.left,
                transform: "translateY(-100%)",
              }}
            >
              {text}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

function StatusChoiceButton({
  label,
  enabled,
  hint,
  tone = "primary",
  onPick,
}: {
  label: string;
  enabled: boolean;
  hint: string | null;
  tone?: "primary" | "secondary";
  onPick: () => void;
}) {
  return (
    <HoverHint
      text={enabled ? undefined : (hint ?? undefined)}
      className="block min-w-0"
    >
      <button
        type="button"
        aria-disabled={!enabled}
        className={cn(
          "h-9 w-full truncate rounded-[8px] px-2 text-[13px] font-semibold",
          tone === "secondary" ? "bg-[#F2F2F2] text-[#111118]" : "text-white",
          !enabled && "cursor-not-allowed opacity-50",
        )}
        style={tone === "primary" ? { background: ORANGE } : undefined}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!enabled) return;
          onPick();
        }}
      >
        {label}
      </button>
    </HoverHint>
  );
}

function StepNode({
  step,
  order,
  lockReason,
  allowHover = true,
  allowStatusChange = true,
  onStatusClick,
}: {
  step: TimelineStep;
  order: CustomerOrderRow;
  lockReason?: string;
  allowHover?: boolean;
  allowStatusChange?: boolean;
  onStatusClick: (anchor: DOMRect) => void;
}) {
  const [hover, setHover] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, placeAbove: false });
  const nodeRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  function place() {
    const rect = nodeRef.current?.getBoundingClientRect();
    if (!rect) return;

    // Requested hover card is taller (line items); others are ~160px.
    const cardWidth = step.key === "requested" ? 260 : 220;
    const estimatedHeight = step.key === "requested" ? 220 : 160;
    const gap = 8;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    // Prefer below; only flip above when there is not enough room under the node
    // but enough room above (avoids clipping with a single top row).
    const placeAbove =
      spaceBelow < estimatedHeight + gap && spaceAbove > spaceBelow;

    setPos({
      top: placeAbove ? rect.top - gap : rect.bottom + gap,
      left: Math.max(
        12,
        Math.min(
          rect.left + rect.width / 2 - cardWidth / 2,
          window.innerWidth - cardWidth - 12,
        ),
      ),
      placeAbove,
    });
  }

  function show() {
    if (!allowHover || !step.done) return;
    window.clearTimeout(hideTimer.current);
    place();
    setHover(true);
  }

  function hide() {
    hideTimer.current = window.setTimeout(() => setHover(false), 140);
  }

  return (
    <div
      ref={nodeRef}
      className="relative flex min-w-0 flex-col items-center px-0.5"
      onMouseEnter={show}
      onMouseLeave={hide}
    >
      <div className="mb-1.5 flex h-[14px] w-full items-end justify-center truncate text-center text-[10px] font-medium text-[#111118] sm:text-[11px]">
        {step.done && step.shortLabel ? step.shortLabel : null}
      </div>

      <HoverHint text={lockReason} className="z-[1] inline-flex">
        <button
          type="button"
          data-status-node
          aria-disabled={lockReason ? true : undefined}
          onClick={(event) => {
            event.stopPropagation();
            if (lockReason || !allowStatusChange) return;
            onStatusClick(event.currentTarget.getBoundingClientRect());
          }}
          className={cn(
            "z-[1] flex size-[18px] shrink-0 items-center justify-center rounded-full",
            lockReason && "cursor-not-allowed opacity-40",
            step.done
              ? step.final
                ? "bg-[#242424]"
                : "bg-[#F57850]"
              : "border border-[#00000014] bg-[#EFEDEA]",
          )}
        >
          {step.done ? (
            <Check size={10} className="text-white" strokeWidth={3} />
          ) : null}
        </button>
      </HoverHint>

      <div className="mt-1.5 min-h-[14px] w-full truncate text-center text-[11px] leading-tight font-medium text-[#6B7180]">
        {step.done ? display(step.at) : null}
      </div>

      {hover && step.done
        ? createPortal(
            <div
              role="tooltip"
              className="pointer-events-auto fixed z-[100] hidden sm:block"
              style={{
                top: pos.top,
                left: pos.left,
                transform: pos.placeAbove ? "translateY(-100%)" : undefined,
              }}
              onMouseEnter={show}
              onMouseLeave={hide}
            >
              <HoverCard step={step} order={order} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function OrderTimelineTrack({
  order,
  canChangeStatus = true,
  canSeeStatusInfo = true,
  onStatusClick,
}: {
  order: CustomerOrderRow;
  canChangeStatus?: boolean;
  canSeeStatusInfo?: boolean;
  onStatusClick: (stepKey: TimelineStepKey, anchor: DOMRect) => void;
}) {
  const progressIndex = orderProgressIndex(order.steps, order.status);
  const nextStep = STEPS_META[progressIndex + 1] ?? null;

  return (
    <div className="relative">
      <div className="pointer-events-none absolute top-[29px] right-[8%] left-[8%] flex">
        {order.steps.slice(0, -1).map((step, index) => {
          const segmentDone =
            order.steps[index]?.done && order.steps[index + 1]?.done;
          return (
            <div
              key={step.key}
              className={cn(
                "h-0 flex-1 border-t",
                segmentDone
                  ? "border-solid border-[#00000014]"
                  : "border-dashed border-[#00000014]",
              )}
            />
          );
        })}
      </div>
      <div className="relative grid grid-cols-6">
        {order.steps.map((step, index) => {
          const skipped = index > progressIndex + 1;
          const lockReason = skipped
            ? nextStep
              ? `You can't skip a status. Move to ${nextStep.header} first.`
              : "You can't skip a status."
            : undefined;
          return (
            <StepNode
              key={step.key}
              step={step}
              order={order}
              lockReason={lockReason}
              allowHover={canSeeStatusInfo}
              allowStatusChange={canChangeStatus}
              onStatusClick={(anchor) => {
                if (lockReason || !canChangeStatus) return;
                onStatusClick(step.key, anchor);
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

function DayHeaderIcon() {
  const [useFallback, setUseFallback] = useState(false);

  if (useFallback) {
    return <Truck size={15} className="shrink-0 text-[#F57850]" aria-hidden />;
  }

  return (
    <img
      src="/icons/track-icon.png"
      alt=""
      className="size-[15px] shrink-0 object-contain"
      onError={() => setUseFallback(true)}
    />
  );
}

export default function CustomerOrdersPage() {
  useDocumentTitle("Customer Orders");
  const { sessionPermissions } = useRolesUsers();
  const canViewDetails = sessionPermissions.customerOrdersViewDetails;
  const canChangeStatus = sessionPermissions.customerOrdersChangeStatuses;
  const canSeeStatusInfo = sessionPermissions.customerOrdersStatusHover;
  const canSeeCompleted = sessionPermissions.customerOrdersAccessCompleted;

  const { packingByCode } = usePackingHandoff();
  const { notifyApiError } = useApiFeedback();
  const apiConfigured = isApiConfigured();

  const [orders, setOrders] = useState(() =>
    apiConfigured ? [] : ACTIVE_ORDERS,
  );
  const [completedOrders, setCompletedOrders] = useState<CompletedOrder[]>(
    () => (apiConfigured ? [] : COMPLETED_ORDERS),
  );
  const [loading, setLoading] = useState(apiConfigured);
  const [completedLoading, setCompletedLoading] = useState(apiConfigured);
  const [activeTab, setActiveTab] = useState<"Orders" | "Completed">("Orders");
  useEffect(() => {
    if (!canSeeCompleted && activeTab === "Completed") setActiveTab("Orders");
  }, [activeTab, canSeeCompleted]);
  const [appliedDateId, setAppliedDateId] = useState(() =>
    toDeliveryDateId(upcomingCustomerDeliveryDate()),
  );
  const [search, setSearch] = useState("");
  // Filtering runs over every loaded order; defer it so typing stays responsive.
  const deferredSearch = useDeferredValue(search);
  const [statusFilter, setStatusFilter] = useState("");
  const [zipFilter, setZipFilter] = useState("");
  const [sortBy, setSortBy] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<CustomerOrderRow | null>(null);
  const [orderItemsLoading, setOrderItemsLoading] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const ordersEpochRef = useRef(0);
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const calendarAnchorRef = useRef<HTMLDivElement>(null);
  const [statusMenu, setStatusMenu] = useState<{
    orderId: string;
    stepKey: TimelineStepKey;
    top: number;
    left: number;
    placeAbove: boolean;
  } | null>(null);
  const [statusChange, setStatusChange] = useState<{
    orderId: string;
    stepKey: TimelineStepKey;
    direction: StatusDirection;
    at?: string;
    temperature?: number;
    returnedBottles?: number;
  } | null>(null);
  const [statusMenuTemperature, setStatusMenuTemperature] = useState("");
  const [statusMenuTemperatureError, setStatusMenuTemperatureError] = useState<
    string | undefined
  >();
  const [statusMenuReturnedBottles, setStatusMenuReturnedBottles] =
    useState("");
  const [statusMenuReturnedBottlesError, setStatusMenuReturnedBottlesError] =
    useState<string | undefined>();
  const [statusSaving, setStatusSaving] = useState(false);

  useEffect(() => {
    if (!apiConfigured) return;
    let cancelled = false;
    setLoading(true);
    const epoch = ordersEpochRef.current;

    void collectPaginated((page, limit) =>
      ordersApi.list({
        page,
        limit,
        type: "standard",
        fresh: true,
      }),
    )
      .then((remote) => {
        if (cancelled || epoch !== ordersEpochRef.current) return;
        const mapped: CustomerOrderRow[] = remote.map((order, index) =>
          mapApiOrderToActive(order, `API-CO-${index + 1}`),
        );
        setOrders(mapped);
      })
      .catch((error) => {
        if (cancelled) return;
        notifyApiError(error, "Failed to load customer orders.");
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiConfigured, notifyApiError]);

  useEffect(() => {
    if (!apiConfigured || activeTab !== "Completed") return;
    let cancelled = false;
    setCompletedLoading(true);
    void loadCompletedStandardOrders()
      .then((remote) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const mapped: CompletedOrder[] = [];
        remote.forEach((order, index) => {
          const row = mapApiOrderToCompleted(order, index);
          if (seen.has(row.id)) return;
          seen.add(row.id);
          mapped.push({ ...row, finished: true });
        });
        setCompletedOrders(mapped);
      })
      .catch((error) => {
        if (!cancelled) {
          notifyApiError(error, "Failed to load completed orders.");
        }
      })
      .finally(() => {
        if (!cancelled) setCompletedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, apiConfigured, notifyApiError]);

  useEffect(() => {
    if (!statusMenu) return;

    function onPointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("[data-status-menu]") ||
        target?.closest("[data-status-node]")
      ) {
        return;
      }
      setStatusMenu(null);
    }

    function onRepositionClose() {
      setStatusMenu(null);
    }

    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onRepositionClose);
    window.addEventListener("scroll", onRepositionClose, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onRepositionClose);
      window.removeEventListener("scroll", onRepositionClose, true);
    };
  }, [statusMenu]);

  const ordersWithPacking = useMemo(
    () =>
      orders.map((order) => {
        const packing = packingByCode[order.id];
        if (!packing) return order;
        if (!apiConfigured) return applyPackingHandoff(order, packing);
        return {
          ...order,
          coolerIds: packing.coolerIds.length
            ? packing.coolerIds
            : order.coolerIds,
          packingNotes: packing.packingNotes?.trim()
            ? packing.packingNotes
            : order.packingNotes,
        };
      }),
    [apiConfigured, orders, packingByCode],
  );

  const deliveryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const order of filterActiveOrders(
      ordersWithPacking,
      deferredSearch,
      statusFilter,
    )) {
      if (!order.deliveryDateId) continue;
      counts.set(
        order.deliveryDateId,
        (counts.get(order.deliveryDateId) ?? 0) + 1,
      );
    }
    return counts;
  }, [deferredSearch, ordersWithPacking, statusFilter]);
  const chipAnchorDateId =
    appliedDateId && isCustomerDeliveryDateId(appliedDateId)
      ? appliedDateId
      : toDeliveryDateId(upcomingCustomerDeliveryDate());
  const { chipRowRef, chips: deliveryChips } = useWeekChipWindow(
    chipAnchorDateId,
    deliveryCounts,
    CUSTOMER_DELIVERY_WEEKDAYS,
  );

  const filteredActive = useMemo(
    () =>
      filterActiveOrders(
        ordersWithPacking,
        deferredSearch,
        statusFilter,
        appliedDateId,
      ),
    [appliedDateId, deferredSearch, ordersWithPacking, statusFilter],
  );

  const activeWindow = usePagedList(
    filteredActive,
    `${deferredSearch}|${statusFilter}|${appliedDateId}`,
  );
  const visibleActive = activeWindow.visible;

  const completedForTable = useMemo(
    () => completedDataset(completedOrders, apiConfigured),
    [apiConfigured, completedOrders],
  );

  const filteredCompleted = useMemo(
    () =>
      filterCompletedOrders(
        completedForTable,
        deferredSearch,
        zipFilter,
        sortBy,
      ),
    [completedForTable, deferredSearch, sortBy, zipFilter],
  );

  const completedWindow = usePagedList(
    filteredCompleted,
    `${deferredSearch}|${zipFilter}|${sortBy}`,
  );

  const visibleCompleted = completedWindow.visible;

  const completedGroups = useMemo(() => {
    const weeks = new Map<string, Map<string, CompletedOrder[]>>();
    visibleCompleted.forEach((order) => {
      if (!weeks.has(order.week)) weeks.set(order.week, new Map());
      const days = weeks.get(order.week)!;
      if (!days.has(order.day)) days.set(order.day, []);
      days.get(order.day)!.push(order);
    });
    return Array.from(weeks.entries());
  }, [visibleCompleted]);

  const zipOptions = useMemo(
    () =>
      Array.from(
        new Set(completedForTable.map((order) => order.zip).filter(Boolean)),
      ).sort(),
    [completedForTable],
  );

  const selectedOrder =
    ordersWithPacking.find((order) => order.id === selectedOrderId) ??
    completedOrders.find((order) => order.id === selectedOrderId)?.detail ??
    null;

  const selectedRecordId = selectedOrder?.recordId;
  const packingRowsRef = useRef(ordersWithPacking);
  packingRowsRef.current = ordersWithPacking;
  const completedRowsRef = useRef(completedOrders);
  completedRowsRef.current = completedOrders;

  useEffect(() => {
    if (!apiConfigured || !selectedOrderId || !selectedRecordId) {
      setOrderDetail(null);
      setOrderItemsLoading(false);
      return;
    }
    const listRow =
      packingRowsRef.current.find((order) => order.id === selectedOrderId) ??
      completedRowsRef.current.find((order) => order.id === selectedOrderId)
        ?.detail;
    if (!listRow) return;
    let cancelled = false;
    const waitingForItems = listRow.items.length === 0;
    if (waitingForItems) setOrderItemsLoading(true);
    void ordersApi
      .getById(selectedRecordId)
      .then((order) => {
        if (cancelled) return;
        const mapped = mapApiOrderToActive(order, listRow.id);
        setOrderDetail({
          ...listRow,
          ...mapped,
          id: listRow.id,
          recordId: listRow.recordId,
          customerName:
            mapped.customerName !== "N/A"
              ? mapped.customerName
              : listRow.customerName,
          address: mapped.address || listRow.address,
          apt: mapped.apt || listRow.apt,
          city: mapped.city || listRow.city,
          state: mapped.state || listRow.state,
          zip: mapped.zip || listRow.zip,
          items: mapped.items.length ? mapped.items : listRow.items,
          unavailableItems:
            mapped.unavailableItems.length > 0
              ? mapped.unavailableItems
              : listRow.unavailableItems,
          itemCount: mapped.items.length ? mapped.itemCount : listRow.itemCount,
          total: mapped.total || listRow.total,
          packingNotes: mapped.packingNotes || listRow.packingNotes,
          customerNotes: mapped.customerNotes || listRow.customerNotes,
        });
      })
      .catch((error) => {
        if (!cancelled) notifyApiError(error, "Failed to load order details.");
      })
      .finally(() => {
        if (!cancelled) setOrderItemsLoading(false);
      });
    return () => {
      cancelled = true;
      setOrderItemsLoading(false);
    };
  }, [apiConfigured, notifyApiError, selectedOrderId, selectedRecordId]);
  const statusChangeOrder =
    ordersWithPacking.find((order) => order.id === statusChange?.orderId) ??
    null;
  const statusMenuOrder =
    ordersWithPacking.find((order) => order.id === statusMenu?.orderId) ?? null;
  const statusMenuProgress = statusMenuOrder
    ? orderProgressIndex(statusMenuOrder.steps, statusMenuOrder.status)
    : -1;
  const previousStep =
    statusMenuProgress > 0 ? STEPS_META[statusMenuProgress - 1] : null;
  const nextStep =
    statusMenuProgress >= 0 && statusMenuProgress < STEPS_META.length - 1
      ? STEPS_META[statusMenuProgress + 1]
      : null;
  const previousHint =
    previousStep && statusMenuOrder
      ? statusMoveHint(
          previousStep.key,
          statusMenuOrder.steps,
          statusMenuOrder.status,
        )
      : "You can only move to the next status.";
  const nextHint =
    nextStep && statusMenuOrder
      ? statusMoveHint(
          nextStep.key,
          statusMenuOrder.steps,
          statusMenuOrder.status,
        )
      : "This order is already at the last status.";
  const nextIsDelivered = nextStep?.key === "delivered";
  const nextIsCoolerPickup = nextStep?.key === "coolerPickup";
  const showStatusMenuTemperature =
    Boolean(statusMenuOrder) && (nextIsDelivered || statusMenuProgress >= 3);
  const showStatusMenuReturnedBottles =
    Boolean(statusMenuOrder) && (nextIsCoolerPickup || statusMenuProgress >= 4);

  // Unfiltered open orders (closed orders are never listed on this tab).
  const ordersTotal = useMemo(
    () => filterActiveOrders(ordersWithPacking, "", "").length,
    [ordersWithPacking],
  );

  useEffect(() => {
    if (!calendarOpen) return;

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (calendarAnchorRef.current?.contains(target)) return;
      setCalendarOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Close only this popover, not a dialog underneath it.
        event.stopPropagation();
        setCalendarOpen(false);
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [calendarOpen]);

  useEffect(() => {
    if (!appliedDateId || isCustomerDeliveryDateId(appliedDateId)) return;
    setAppliedDateId(
      customerDeliveryDateId(appliedDateId) ||
        toDeliveryDateId(upcomingCustomerDeliveryDate()),
    );
  }, [appliedDateId]);

  function commitDeliveryDate(dateId: string) {
    setAppliedDateId(customerDeliveryDateId(dateId) || dateId);
  }

  function shiftDeliveryDate(delta: number) {
    commitDeliveryDate(shiftCustomerDeliveryDateId(chipAnchorDateId, delta));
  }

  const dateFilterActive = Boolean(appliedDateId);
  const exportCount =
    activeTab === "Orders"
      ? search.trim() || statusFilter || dateFilterActive
        ? filteredActive.length
        : ordersTotal
      : filteredCompleted.length;
  const exportFiltersActive =
    activeTab === "Orders"
      ? Boolean(search.trim() || statusFilter || dateFilterActive)
      : Boolean(search.trim() || zipFilter || statusFilter || sortBy);

  function openStatusChange(orderId: string, stepKey: TimelineStepKey) {
    const existing = ordersWithPacking.find((order) => order.id === orderId);
    if (!existing || statusMoveHint(stepKey, existing.steps, existing.status))
      return;
    let temperature: number | undefined;
    if (stepKey === "delivered") {
      temperature = parseTemperatureInput(statusMenuTemperature);
      if (temperature === undefined) {
        setStatusMenuTemperatureError("Enter the cooler temperature.");
        return;
      }
    }
    let returnedBottles: number | undefined;
    if (stepKey === "coolerPickup") {
      returnedBottles = parseReturnedBottlesInput(statusMenuReturnedBottles);
      if (returnedBottles === undefined) {
        setStatusMenuReturnedBottlesError(
          "Enter how many bottles were returned.",
        );
        return;
      }
    }
    setStatusMenu(null);
    setStatusMenuTemperatureError(undefined);
    setStatusMenuReturnedBottlesError(undefined);
    setStatusChange({
      orderId,
      stepKey,
      direction: "next",
      at: stepKey === "delivered" ? deliveredModalDate(existing) : undefined,
      temperature,
      returnedBottles,
    });
  }

  async function confirmStatusChange() {
    if (!statusChange || statusSaving) return;

    const { orderId, stepKey, at, temperature, returnedBottles } = statusChange;
    const targetIndex = STEPS_META.findIndex((step) => step.key === stepKey);
    if (targetIndex < 0) return;
    const existing = ordersWithPacking.find((order) => order.id === orderId);
    if (!existing || statusMoveHint(stepKey, existing.steps, existing.status))
      return;

    const apiStatus = STEP_API_STATUS[stepKey];
    if (apiStatus === "delivered" && temperature === undefined) return;
    if (apiStatus === "cooler_pickup" && returnedBottles === undefined) return;
    const recordId = ordersWithPacking.find(
      (order) => order.id === orderId,
    )?.recordId;
    setStatusSaving(true);
    try {
      let saved: ApiOrder | null = null;
      if (apiConfigured) {
        if (!recordId) {
          throw new Error("This order is missing a database id.");
        }
        const updated = await ordersApi.updateStatus(
          recordId,
          apiStatus,
          apiStatus === "delivered" && temperature !== undefined
            ? { temperature }
            : apiStatus === "cooler_pickup" && returnedBottles !== undefined
              ? { returnedBottles }
              : undefined,
        );
        saved = responseLooksLikeOrder(updated) ? updated : null;
        if (!saved || !timestampForStep(saved, stepKey)) {
          try {
            const fresh = await ordersApi.getById(recordId);
            if (responseLooksLikeOrder(fresh)) saved = fresh;
          } catch {
            // Status is already saved. Keep the patch body and stamp the step locally.
          }
        }
      }
      const doneCount = targetIndex + 1;
      ordersEpochRef.current += 1;
      setOrders((current) =>
        current.map((order) =>
          order.id === orderId
            ? applySavedOrder(
                order,
                saved,
                apiStatus,
                doneCount,
                at,
                temperature,
                returnedBottles,
              )
            : order,
        ),
      );
      setOrderDetail((current) =>
        current?.id === orderId
          ? applySavedOrder(
              current,
              saved,
              apiStatus,
              doneCount,
              at,
              temperature,
              returnedBottles,
            )
          : current,
      );
      setStatusChange(null);
    } catch (error) {
      notifyApiError(error, "Failed to update order status.");
    } finally {
      setStatusSaving(false);
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Customer Orders"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search"
            />

            {activeTab === "Orders" ? (
              <Select
                value={statusFilter}
                onChange={setStatusFilter}
                aria-label="All Statuses"
                className="w-full sm:w-[168px]"
                options={[
                  { value: "", label: "All Statuses" },
                  { value: "requested", label: "Requested" },
                  { value: "packing", label: "Packing" },
                  { value: "onRoute", label: "On Route" },
                  { value: "delivered", label: "Delivered" },
                  { value: "coolerPickup", label: "Cooler Pickup" },
                ]}
              />
            ) : (
              <>
                <Select
                  value={zipFilter}
                  onChange={setZipFilter}
                  aria-label="All Zip Codes"
                  className="w-full sm:w-[150px]"
                  options={[
                    { value: "", label: "All Zip Codes" },
                    ...zipOptions.map((zip) => ({ value: zip, label: zip })),
                  ]}
                />
                <button
                  type="button"
                  onClick={() => setCalendarOpen((open) => !open)}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] border border-[#00000014] bg-white px-3 text-[13px] text-[#111118] sm:w-auto"
                >
                  <Calendar size={14} className="text-[#8A8A8A]" />
                  Select Date
                </button>
                <Select
                  value={statusFilter}
                  onChange={setStatusFilter}
                  aria-label="All Statuses"
                  className="w-full sm:w-[150px]"
                  options={[{ value: "", label: "All Statuses" }]}
                />
                <Select
                  value={sortBy}
                  onChange={setSortBy}
                  aria-label="Sort by"
                  className="w-full sm:w-[140px]"
                  options={[
                    { value: "", label: "Sort by" },
                    { value: "customer", label: "Customer" },
                    { value: "total", label: "Total" },
                  ]}
                />
              </>
            )}

            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
              <ExportButton
                entityLabel="orders"
                recordCount={exportCount}
                filtersActive={exportFiltersActive}
                onExport={async (request: ExportRequest) => {
                  const isCompleted = activeTab === "Completed";
                  const filename = exportFilename(
                    request.scope === "all"
                      ? isCompleted
                        ? "completed-orders-all"
                        : "customer-orders-all"
                      : isCompleted
                        ? "completed-orders"
                        : "customer-orders",
                  );

                  // Zip / timeline status filters are applied in the UI only.
                  // The date chip selects a whole Thu–Wed week bucket, which
                  // the server's single-day `deliveryDate` filter cannot match.
                  const needsClientFilter =
                    request.scope === "filtered" &&
                    ((isCompleted && Boolean(zipFilter)) ||
                      (!isCompleted && Boolean(statusFilter || appliedDateId)));

                  if (apiConfigured && !needsClientFilter) {
                    await downloadListExport(
                      "/orders",
                      {
                        type: "standard",
                        ...(isCompleted ? { active: false } : {}),
                        ...(request.scope === "filtered" && search.trim()
                          ? { search: search.trim() }
                          : {}),
                      },
                      request.format,
                      filename,
                    );
                    return;
                  }

                  let activeRows = ordersWithPacking;
                  let completedRows = completedOrders;
                  if (apiConfigured && isCompleted) {
                    const finished = await loadCompletedStandardOrders();
                    completedRows = finished.map((order, index) => ({
                      ...mapApiOrderToCompleted(order, index),
                      finished: true,
                    }));
                  } else if (apiConfigured) {
                    const remote = await collectPaginated((page, limit) =>
                      ordersApi.list({
                        page,
                        limit,
                        type: "standard",
                      }),
                    );
                    activeRows = remote.map((order, index) => {
                      const row = mapApiOrderToActive(
                        order,
                        `API-CO-${index + 1}`,
                      );
                      return applyPackingHandoff(row, packingByCode[row.id]);
                    });
                  }

                  if (isCompleted) {
                    const dataset = completedDataset(
                      completedRows,
                      apiConfigured,
                    );
                    const rows =
                      request.scope === "all"
                        ? dataset
                        : filterCompletedOrders(
                            dataset,
                            search,
                            zipFilter,
                            sortBy,
                          );
                    downloadCompletedOrdersCsv(rows, filename);
                    return;
                  }

                  const rows =
                    request.scope === "all"
                      ? filterActiveOrders(activeRows, "", "")
                      : filterActiveOrders(
                          activeRows,
                          search,
                          statusFilter,
                          appliedDateId,
                        );
                  downloadActiveOrdersCsv(rows, filename);
                }}
                className="w-full sm:w-auto"
              />
            </div>
          </div>
        }
        center={
          canSeeCompleted ? (
            <Tabs
              embedded
              aria-label="Order views"
              items={[
                { id: "Orders", label: "Orders", width: 103 },
                { id: "Completed", label: "Completed", width: 118 },
              ]}
              value={activeTab}
              onChange={(id) => {
                setActiveTab(id as "Orders" | "Completed");
                setSelectedOrderId(null);
                setStatusMenu(null);
                setCalendarOpen(false);
              }}
            />
          ) : null
        }
      />

      <div className="relative flex min-h-0 flex-1 flex-col bg-[#FAFAFA]">
        <div className="min-h-0 flex-1 overflow-auto px-4 py-5 md:px-7 md:py-5">
          {activeTab === "Orders" ? (
            <div>
              <p className="mb-2 text-[14px] font-semibold text-[#111118]">
                Delivery date
              </p>
              <div className={DATE_CHIP_ROW}>
                <div ref={chipRowRef} className={DATE_CHIP_SCROLL}>
                  {deliveryChips.map((chip) => {
                    const active = chip.id === appliedDateId;
                    return (
                      <span
                        key={chip.id}
                        data-delivery-date={chip.id}
                        className="shrink-0"
                      >
                        <DeliveryDateChip
                          label={chip.label}
                          count={chip.count}
                          active={active}
                          onClick={() =>
                            commitDeliveryDate(active ? "" : chip.id)
                          }
                        />
                      </span>
                    );
                  })}
                </div>

                <div
                  ref={calendarAnchorRef}
                  className={cn("relative z-30 shrink-0", DATE_NAV_GROUP)}
                >
                  <DateNavButton
                    aria-label="Previous dates"
                    disabled={
                      chipAnchorDateId <=
                      earliestCarouselChipId(chipAnchorDateId)
                    }
                    onClick={() => shiftDeliveryDate(-1)}
                  >
                    <ChevronLeft size={14} />
                  </DateNavButton>
                  <DateNavButton
                    aria-label="Next dates"
                    onClick={() => shiftDeliveryDate(1)}
                  >
                    <ChevronRight size={14} />
                  </DateNavButton>
                  <DateNavButton
                    aria-label="Calendar"
                    aria-expanded={calendarOpen}
                    onClick={() => setCalendarOpen((open) => !open)}
                  >
                    <CalendarIcon />
                  </DateNavButton>

                  {calendarOpen ? (
                    <DeliveryDateCalendar
                      deliveryWeekdays={CUSTOMER_DELIVERY_WEEKDAYS}
                      minDateId={earliestCarouselChipId(chipAnchorDateId)}
                      dateCounts={deliveryCounts}
                      selectedDateId={appliedDateId}
                      onSelectDate={commitDeliveryDate}
                      onClose={() => setCalendarOpen(false)}
                      initialMonth={
                        parseDeliveryDateId(appliedDateId) ?? new Date()
                      }
                    />
                  ) : null}
                </div>
              </div>

              {loading ? (
                <AppLoader variant="table" label="Loading orders" />
              ) : (
                <ScrollTable
                  minWidth={1100}
                  className="mt-4 max-h-[min(720px,calc(100dvh-16rem))]"
                >
                  <div
                    className={cn(
                      ACTIVE_ORDER_COLUMNS,
                      TABLE_HEADER,
                      PINNED_HEADER,
                      "h-10 border-b border-[#00000014]",
                    )}
                  >
                    <div>Customer Order ID</div>
                    {STEPS_META.map((step) => (
                      <div key={step.key} className="text-center">
                        {step.header}
                      </div>
                    ))}
                  </div>

                  {visibleActive.length === 0 ? (
                    <div className="px-4 py-10 text-center text-[13px] text-[#8A8A8A]">
                      No orders found
                    </div>
                  ) : (
                    visibleActive.map((order) => (
                      <div
                        key={order.id}
                        className={cn(
                          ACTIVE_ORDER_COLUMNS,
                          "relative bg-white py-4",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (canViewDetails) setSelectedOrderId(order.id);
                          }}
                          className="text-left"
                        >
                          <div className="flex items-center gap-1 text-[16px] font-semibold text-[#2E2E2E]">
                            {display(order.customerName)}
                            {canViewDetails ? (
                              <ChevronRight
                                size={13}
                                className="text-[#A9A9A9]"
                              />
                            ) : null}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <IdPill>{order.id}</IdPill>
                            <span className="text-[12px] text-[#8A8A8A]">
                              {order.itemCount}{" "}
                              {order.itemCount === 1 ? "item" : "items"}
                            </span>
                          </div>
                        </button>

                        <div className="col-span-6">
                          <OrderTimelineTrack
                            order={order}
                            canChangeStatus={canChangeStatus}
                            canSeeStatusInfo={canSeeStatusInfo}
                            onStatusClick={(stepKey, anchor) => {
                              if (!canChangeStatus) return;
                              const progress = orderProgressIndex(
                                order.steps,
                                order.status,
                              );
                              const stepIndex = STEPS_META.findIndex(
                                (step) => step.key === stepKey,
                              );
                              if (stepIndex > progress + 1) return;
                              const menuWidth = 260;
                              const nextIndex = progress + 1;
                              const menuHeight =
                                nextIndex === 4 || progress >= 4
                                  ? 248
                                  : nextIndex === 3 || progress >= 3
                                    ? 156
                                    : 96;
                              const gap = 8;
                              const spaceBelow =
                                window.innerHeight - anchor.bottom;
                              const spaceAbove = anchor.top;
                              const placeAbove =
                                spaceBelow < menuHeight + gap &&
                                spaceAbove > spaceBelow;
                              const closing =
                                statusMenu?.orderId === order.id &&
                                statusMenu.stepKey === stepKey;
                              setStatusMenuTemperature(
                                closing
                                  ? ""
                                  : temperatureInputValue(order.temperature),
                              );
                              setStatusMenuTemperatureError(undefined);
                              setStatusMenuReturnedBottles(
                                closing
                                  ? ""
                                  : order.returnedBottles !== undefined
                                    ? String(order.returnedBottles)
                                    : "",
                              );
                              setStatusMenuReturnedBottlesError(undefined);
                              setStatusMenu(
                                closing
                                  ? null
                                  : {
                                      orderId: order.id,
                                      stepKey,
                                      placeAbove,
                                      top: placeAbove
                                        ? anchor.top - gap
                                        : anchor.bottom + gap,
                                      left: Math.max(
                                        12,
                                        Math.min(
                                          anchor.left +
                                            anchor.width / 2 -
                                            menuWidth / 2,
                                          window.innerWidth - menuWidth - 12,
                                        ),
                                      ),
                                    },
                              );
                            }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </ScrollTable>
              )}
            </div>
          ) : completedLoading && completedOrders.length === 0 ? (
            <AppLoader variant="table" label="Loading completed orders" />
          ) : completedGroups.length === 0 ? (
            <p className="text-[14px] text-[#6B7180]">
              No completed orders yet.
            </p>
          ) : (
            <div className="space-y-8">
              {completedGroups.map(([week, days]) => (
                <section key={week}>
                  <h2 className="mb-5 text-[22px] font-semibold tracking-tight text-[#111118]">
                    {week}
                  </h2>
                  {Array.from(days.entries()).map(([day, dayOrders]) => (
                    <div
                      key={day}
                      className="mb-6 overflow-hidden rounded-[12px] border border-[#00000014] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    >
                      <div className="flex h-10 items-center gap-2 border-b border-[#00000014] bg-[#FBF9F9] px-4 text-[14px] font-semibold text-[#111118]">
                        <DayHeaderIcon />
                        <span>
                          {day}
                          <span className="font-medium text-[#8A8A8A]">
                            {" "}
                            · {dayOrders.length} orders
                          </span>
                        </span>
                      </div>
                      <ScrollTable minWidth={860} bare>
                        <div>
                          <div
                            className={cn(
                              COMPLETED_ORDER_COLUMNS,
                              TABLE_HEADER,
                              PINNED_HEADER,
                              "h-10 border-b border-[#00000014]",
                            )}
                          >
                            <div>Customer Order ID</div>
                            <div>Customer</div>
                            <div>Address</div>
                            <div>Zip Code</div>
                            <div>Order Date</div>
                            <div>Delivered</div>
                            <div>Items</div>
                            <div>Total</div>
                          </div>
                          {dayOrders.map((order) => (
                            <div
                              key={order.id}
                              role={canViewDetails ? "button" : undefined}
                              tabIndex={canViewDetails ? 0 : undefined}
                              onClick={() => {
                                if (canViewDetails)
                                  setSelectedOrderId(order.id);
                              }}
                              onKeyDown={(event) => {
                                if (!canViewDetails) return;
                                if (
                                  event.key === "Enter" ||
                                  event.key === " "
                                ) {
                                  event.preventDefault();
                                  setSelectedOrderId(order.id);
                                }
                              }}
                              className={cn(
                                COMPLETED_ORDER_COLUMNS,
                                "cursor-pointer border-b border-[#00000014] py-3.5 text-[13px] text-[#111118] last:border-b-0 hover:bg-[#F7F5F4]",
                                selectedOrderId === order.id && "bg-[#FFF8F5]",
                              )}
                            >
                              <IdPill>{order.id}</IdPill>
                              <div className="flex items-center gap-1 font-semibold">
                                {display(order.customer)}
                                <ChevronRight
                                  size={13}
                                  className="shrink-0 text-[#A9A9A9]"
                                />
                              </div>
                              <LocationHover
                                className="text-[13px] text-[#111118]"
                                fullAddress={order.address}
                              >
                                {display(order.address)}
                              </LocationHover>
                              <div>{display(order.zip)}</div>
                              <div className="text-[#111118]">
                                {display(order.orderDate)}
                              </div>
                              <div className="text-[#111118]">
                                {display(order.delivered)}
                              </div>
                              <div>{order.items}</div>
                              <div className="font-bold">
                                {currency(order.total)}
                              </div>
                            </div>
                          ))}
                        </div>
                      </ScrollTable>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}

          <PaginationBar
            page={
              activeTab === "Orders" ? activeWindow.page : completedWindow.page
            }
            total={
              activeTab === "Orders"
                ? activeWindow.total
                : completedWindow.total
            }
            pageSize={
              activeTab === "Orders"
                ? activeWindow.pageSize
                : completedWindow.pageSize
            }
            onPageChange={
              activeTab === "Orders"
                ? activeWindow.setPage
                : completedWindow.setPage
            }
            onPageSizeChange={(nextSize) => {
              activeWindow.setPageSize(nextSize);
              completedWindow.setPageSize(nextSize);
            }}
          />
        </div>

        {statusMenu
          ? createPortal(
              <div
                data-status-menu
                className="fixed z-[100] w-[260px] rounded-[12px] border border-[#00000014] bg-white p-3 shadow-[0_8px_28px_rgba(0,0,0,0.12)]"
                style={{
                  top: statusMenu.top,
                  left: statusMenu.left,
                  transform: statusMenu.placeAbove
                    ? "translateY(-100%)"
                    : undefined,
                }}
              >
                <div className="mb-2 text-[14px] font-semibold text-[#111118]">
                  Change Status
                </div>
                <div className="flex gap-2">
                  {previousStep ? (
                    <div className="min-w-0 flex-1">
                      <StatusChoiceButton
                        label={statusMenuLabel(previousStep.key)}
                        enabled={previousHint === null}
                        hint={previousHint}
                        tone="secondary"
                        onPick={() =>
                          openStatusChange(statusMenu.orderId, previousStep.key)
                        }
                      />
                    </div>
                  ) : null}
                  {nextStep ? (
                    <div className="min-w-0 flex-1">
                      <StatusChoiceButton
                        label={statusMenuLabel(nextStep.key)}
                        enabled={nextHint === null}
                        hint={nextHint}
                        onPick={() =>
                          openStatusChange(statusMenu.orderId, nextStep.key)
                        }
                      />
                    </div>
                  ) : null}
                </div>
                {showStatusMenuTemperature ? (
                  <div className="mt-3">
                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="status-menu-temperature"
                        className="text-[13px] text-[#111118]"
                      >
                        Temperature
                      </label>
                      {nextIsDelivered ? (
                        <div className="relative">
                          <Input
                            id="status-menu-temperature"
                            type="text"
                            inputMode="decimal"
                            value={statusMenuTemperature}
                            onChange={(event) => {
                              setStatusMenuTemperature(event.target.value);
                              if (statusMenuTemperatureError) {
                                setStatusMenuTemperatureError(undefined);
                              }
                            }}
                            placeholder="54"
                            aria-invalid={Boolean(statusMenuTemperatureError)}
                            className={cn(
                              "h-8 w-[78px] rounded-[8px] pr-7 text-right text-[13px]",
                              statusMenuTemperatureError &&
                                "border-danger focus:border-danger",
                            )}
                          />
                          <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[12px] text-[#8A8A8A]">
                            °F
                          </span>
                        </div>
                      ) : (
                        <div className="inline-flex h-8 min-w-[78px] items-center justify-center rounded-[8px] border border-[#00000014] bg-white px-2 text-[13px] text-[#111118]">
                          {statusMenuOrder?.temperature !== undefined
                            ? formatTemperature(statusMenuOrder.temperature)
                            : "—"}
                        </div>
                      )}
                    </div>
                    {statusMenuTemperatureError ? (
                      <p className="text-danger mt-1 text-right text-[11px]">
                        {statusMenuTemperatureError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {showStatusMenuReturnedBottles ? (
                  <div className="mt-3">
                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="status-menu-returned-bottles"
                        className="text-[13px] text-[#111118]"
                      >
                        Return Bottles
                      </label>
                      {nextIsCoolerPickup ? (
                        <Input
                          id="status-menu-returned-bottles"
                          type="text"
                          inputMode="numeric"
                          value={statusMenuReturnedBottles}
                          onChange={(event) => {
                            setStatusMenuReturnedBottles(event.target.value);
                            if (statusMenuReturnedBottlesError) {
                              setStatusMenuReturnedBottlesError(undefined);
                            }
                          }}
                          placeholder="0"
                          aria-invalid={Boolean(statusMenuReturnedBottlesError)}
                          className={cn(
                            "h-8 w-[78px] rounded-[8px] text-right text-[13px]",
                            statusMenuReturnedBottlesError &&
                              "border-danger focus:border-danger",
                          )}
                        />
                      ) : (
                        <div className="inline-flex h-8 min-w-[78px] items-center justify-center rounded-[8px] border border-[#00000014] bg-white px-2 text-[13px] text-[#111118]">
                          {statusMenuOrder?.returnedBottles !== undefined
                            ? statusMenuOrder.returnedBottles
                            : "—"}
                        </div>
                      )}
                    </div>
                    {nextIsCoolerPickup ? (
                      <p className="mt-1 text-[11px] text-[#8A8A8A]">
                        ${BOTTLE_CREDIT_DOLLARS.toFixed(2)} credit per bottle on
                        the next order
                        {parseReturnedBottlesInput(
                          statusMenuReturnedBottles,
                        ) !== undefined
                          ? ` · ${currency(
                              (parseReturnedBottlesInput(
                                statusMenuReturnedBottles,
                              ) ?? 0) * BOTTLE_CREDIT_DOLLARS,
                            )}`
                          : ""}
                      </p>
                    ) : null}
                    {statusMenuReturnedBottlesError ? (
                      <p className="text-danger mt-1 text-right text-[11px]">
                        {statusMenuReturnedBottlesError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>,
              document.body,
            )
          : null}

        <StatusChangeModal
          open={Boolean(statusChange)}
          direction={statusChange?.direction ?? "next"}
          stepKey={statusChange?.stepKey ?? "requested"}
          order={statusChangeOrder}
          deliveredAt={statusChange?.at}
          returnedBottles={statusChange?.returnedBottles}
          saving={statusSaving}
          onClose={() => {
            if (!statusSaving) setStatusChange(null);
          }}
          onConfirm={() => void confirmStatusChange()}
        />
      </div>

      {selectedOrder ? (
        <OrderDetailPanel
          order={
            orderDetail?.id === selectedOrder.id ? orderDetail : selectedOrder
          }
          itemsLoading={
            orderItemsLoading &&
            (orderDetail?.id === selectedOrder.id
              ? orderDetail.items.length === 0
              : selectedOrder.items.length === 0)
          }
          onClose={() => setSelectedOrderId(null)}
        />
      ) : null}
    </div>
  );
}
