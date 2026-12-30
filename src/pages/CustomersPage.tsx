import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Flag, X } from "lucide-react";

import { EditCustomerModal } from "@/components/customers/EditCustomerModal";
import { Header } from "@/components/layout/AdminHeader";
import { ExportButton } from "@/components/shared/ExportButton";
import { LocationHover } from "@/components/shared/LocationHover";
import { AppLoader } from "@/components/ui/AppLoader";
import { IdPill } from "@/components/ui/Badge";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";
import { PINNED_HEADER, SUB_ROW_PAD, TABLE_HEADER } from "@/constants/table";
import { ADMIN_CUSTOMERS } from "@/data/admin";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagedList } from "@/hooks/usePagedList";
import {
  collectPaginated,
  downloadListExport,
  isApiConfigured,
  mapApiUserToAdminCustomer,
  orderModelId,
  orderRecordId,
  ordersApi,
  usersApi,
  type ApiOrder,
} from "@/lib/api";
import { centsToDollars } from "@/lib/api/mappers";
import type { ExportRequest } from "@/types/export";
import type {
  AdminCustomer,
  AdminCustomerOrder,
  AdminCustomerOrderStatus,
} from "@/types/admin";
import { cn } from "@/utils/cn";
import { deliveryDateIdFromValue } from "@/utils/deliveryCalendar";
import { isUuid, recordRef } from "@/utils/entityIds";
import { downloadCsvFile, exportFilename } from "@/utils/csvExport";
import {
  formatCityState,
  formatFullAddress,
  resolveFullAddress,
} from "@/utils/format";
import {
  customerFormFromRecord,
  type CustomerFormValues,
} from "@/utils/customerForm";
import {
  readOrderCoolerIds,
  readCustomerNotes,
  readPackingNotes,
  readSourceName,
} from "@/utils/orderDetail";
import { usePackingHandoff } from "@/context/PackingHandoffContext";
import { paginatedListTotal } from "@/utils/listCounts";

const COMPLETED_ORDER_STATUSES = [
  "delivered",
  "cooler_pickup",
  "return",
  "archived",
] as const;

let standardOrdersPromise: Promise<ApiOrder[]> | null = null;

function loadStandardOrders() {
  if (!standardOrdersPromise) {
    standardOrdersPromise = (async () => {
      // Start the open list and every completed-status list together.
      const [openResult, ...extras] = await Promise.allSettled([
        collectPaginated((page, limit) =>
          ordersApi.list({ page, limit, type: "standard", fresh: true }),
        ),
        ...COMPLETED_ORDER_STATUSES.map((status) =>
          collectPaginated((page, limit) =>
            ordersApi.list({
              page,
              limit,
              type: "standard",
              status,
              fresh: true,
            }),
          ),
        ),
      ]);
      // The open list is required; completed-status lists are best effort.
      if (openResult.status === "rejected") throw openResult.reason;
      const seen = new Set<string>();
      const orders: ApiOrder[] = [];
      const groups = [
        openResult.value,
        ...extras.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        ),
      ];
      for (const group of groups) {
        for (const order of group) {
          const key = order.id || order.orderCode || order.code || "";
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          orders.push(order);
        }
      }
      return orders;
    })().catch((error) => {
      standardOrdersPromise = null;
      throw error;
    });
  }
  return standardOrdersPromise;
}

function formatOrderedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function orderOwnerIds(order: ApiOrder) {
  const ids = new Set<string>();
  const push = (value: unknown) => {
    const text = readString(value);
    if (text) ids.add(text);
  };
  push(order.customerId);
  const raw = order as ApiOrder & Record<string, unknown>;
  push(raw.userId);
  push(raw.customerCode);
  const users = Array.isArray(order.users)
    ? order.users
    : order.users
      ? [order.users]
      : [];
  for (const user of users) {
    push(user?.id);
    push(user?.customerCode);
  }
  const customer = raw.customer;
  if (customer && typeof customer === "object") {
    const record = customer as Record<string, unknown>;
    push(record.id);
    push(record.customerCode);
  }
  return ids;
}

function orderBelongsToCustomer(order: ApiOrder, customer: AdminCustomer) {
  const owners = orderOwnerIds(order);
  return (
    (Boolean(customer.recordId) && owners.has(customer.recordId!)) ||
    owners.has(customer.id)
  );
}

function mapOrderStatus(status?: string): AdminCustomerOrderStatus {
  switch ((status ?? "").trim().toLowerCase()) {
    case "packing":
    case "cooler_ready":
    case "loaded":
      return "Packing";
    case "on_route":
      return "Delivering";
    case "delivered":
    case "cooler_pickup":
    case "return":
    case "archived":
    case "completed":
    case "complete":
      return "Completed";
    case "cancelled":
    case "canceled":
      return "Canceled";
    default:
      return "In Progress";
  }
}

function readPaymentStatus(order: ApiOrder) {
  const raw = readString(order.paymentStatus).toLowerCase();
  if (raw === "paid") return "Paid";
  if (raw === "unpaid") return "Unpaid";
  if (raw === "failed") return "Failed";
  if (raw === "card") return "Card";
  if (raw === "cash") return "Cash";
  if (raw === "terminal") return "Terminal";
  if (!raw) return "Unpaid";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function readPackerName(order: ApiOrder) {
  const raw = order as ApiOrder & Record<string, unknown>;
  const packer = raw.packer ?? raw.assignedPacker;
  if (packer && typeof packer === "object") {
    const record = packer as Record<string, unknown>;
    const name = [record.firstName, record.lastName]
      .map(readString)
      .filter(Boolean)
      .join(" ");
    if (name) return name;
    const direct = readString(record.name);
    if (direct) return direct;
  }
  const named = readString(raw.packerName);
  if (named) return named;
  const id = readString(order.packerId);
  return id && !isUuid(id) ? id : undefined;
}

function mapOrderItems(order: ApiOrder) {
  return (order.items ?? []).map((line) => {
    const price = centsToDollars(line.price);
    const quantity = line.quantity ?? 0;
    return {
      itemName: line.name || line.itemName || "N/A",
      sourceName: readSourceName(line as unknown as Record<string, unknown>),
      quantity,
      unit: line.unit || "Each",
      pricePerUnit: price,
      totalPrice: price * quantity,
    };
  });
}

function mapApiOrderToCustomerOrder(
  order: ApiOrder,
  index: number,
): AdminCustomerOrder {
  const created = order.createdAt ?? "";
  return {
    id: orderModelId(order, `ORD-${index + 1}`),
    recordId: orderRecordId(order),
    // Local calendar day, matching the local time shown in `orderedAt`.
    orderDate: deliveryDateIdFromValue(created),
    deliveryDate: deliveryDateIdFromValue(order.deliveryDate),
    deliveryAddress: "",
    orderPrice:
      order.totalPrice != null
        ? Math.max(
            0,
            centsToDollars(order.totalPrice) -
              centsToDollars(
                order.bottleCreditAppliedCents ??
                  order.bottle_credit_applied_cents ??
                  0,
              ),
          )
        : 0,
    returnedBottles:
      order.returnedBottles ?? order.returned_bottles ?? undefined,
    bottleCreditApplied: centsToDollars(
      order.bottleCreditAppliedCents ?? order.bottle_credit_applied_cents ?? 0,
    ),
    bottleCreditEarned: readCreditCents(
      order.bottleCreditGrantedCents ?? order.bottle_credit_granted_cents,
    ),
    paymentStatus: readPaymentStatus(order),
    status: mapOrderStatus(order.status),
    items: mapOrderItems(order),
    packerAssigned: readPackerName(order),
    coolerIds: readOrderCoolerIds(order),
    packingNotes: readPackingNotes(order) || undefined,
    customerNotes: readCustomerNotes(order) || undefined,
    orderedAt: created ? formatOrderedAt(created) : undefined,
  };
}

function applyOrderDetail(
  order: ApiOrder,
  fallback: AdminCustomerOrder,
): AdminCustomerOrder {
  const mapped = mapApiOrderToCustomerOrder(order, 0);
  return {
    ...fallback,
    ...mapped,
    id: fallback.id,
    deliveryAddress: fallback.deliveryAddress,
    items: mapped.items.length ? mapped.items : fallback.items,
    orderPrice:
      order.totalPrice != null ? mapped.orderPrice : fallback.orderPrice,
    packerAssigned: mapped.packerAssigned ?? fallback.packerAssigned,
    coolerIds: mapped.coolerIds?.length ? mapped.coolerIds : fallback.coolerIds,
    packingNotes: mapped.packingNotes || fallback.packingNotes,
    customerNotes: mapped.customerNotes || fallback.customerNotes,
    returnedBottles: mapped.returnedBottles ?? fallback.returnedBottles,
    bottleCreditApplied:
      mapped.bottleCreditApplied ?? fallback.bottleCreditApplied,
    bottleCreditEarned:
      mapped.bottleCreditEarned ?? fallback.bottleCreditEarned,
  };
}

/** Cents → dollars, keeping "not sent by the API" as undefined. */
function readCreditCents(cents: number | null | undefined) {
  return typeof cents === "number" && Number.isFinite(cents)
    ? centsToDollars(cents)
    : undefined;
}

function currency(value: number) {
  return `$${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Bottle credits read as "$15" / "$4.50"; no credit reads as "—". */
function creditLabel(value?: number) {
  if (!value || value <= 0) return "—";
  return Number.isInteger(value) ? `$${value}` : currency(value);
}

function formatShortDate(iso: string) {
  if (!iso?.trim()) return "N/A";
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatDeliveryDate(iso: string) {
  if (!iso?.trim()) return "N/A";
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    weekday: "long",
  });
}

function dayAbbrev(day?: string) {
  if (!day) return "N/A";
  return day.slice(0, 3);
}

function matchesCustomerListFilters(
  customer: AdminCustomer,
  criteria: {
    query: string;
    applyQuery: boolean;
    zipFilter: string;
    orderCountFilter: string;
  },
) {
  const normalized = criteria.query.toLowerCase();
  const matchesQuery =
    !criteria.applyQuery ||
    !normalized ||
    customer.id.toLowerCase().includes(normalized) ||
    `${customer.firstName} ${customer.lastName}`
      .toLowerCase()
      .includes(normalized);
  const matchesZip = !criteria.zipFilter || customer.zip === criteria.zipFilter;
  const matchesOrders =
    !criteria.orderCountFilter ||
    (criteria.orderCountFilter === "1-10" && customer.orderQuantity <= 10) ||
    (criteria.orderCountFilter === "11-20" &&
      customer.orderQuantity >= 11 &&
      customer.orderQuantity <= 20) ||
    (criteria.orderCountFilter === "21+" && customer.orderQuantity >= 21);
  return matchesQuery && matchesZip && matchesOrders;
}

const CUSTOMER_EXPORT_HEADERS = [
  "ID",
  "Customer",
  "Email",
  "Phone",
  "Address",
  "Street",
  "Apt",
  "City",
  "State",
  "Zip",
  "Orders",
  "Total",
  "Credits",
  "Last Order",
  "Delivery Day",
] as const;

function downloadCustomersCsv(customers: AdminCustomer[], filename: string) {
  downloadCsvFile(filename, [
    [...CUSTOMER_EXPORT_HEADERS],
    ...customers.map((customer) => {
      const address = parseAddress(customer.fullAddress);
      return [
        customer.id,
        `${customer.firstName} ${customer.lastName}`.trim() || "—",
        customer.email.trim() || "—",
        customer.phone.trim() || "—",
        customer.fullAddress.trim() || customer.shortLocation.trim() || "—",
        address.street || "—",
        address.apt || "—",
        address.city || "—",
        address.state || "—",
        address.zip || customer.zip || "—",
        String(customer.orderQuantity),
        currency(customer.lifetimeTotal),
        creditLabel(customer.bottleCredit),
        formatShortDate(customer.lastOrderedDate),
        dayAbbrev(customer.deliveryDay),
      ];
    }),
  ]);
}

function parseAddress(fullAddress: string) {
  const parts = fullAddress.split(",").map((part) => part.trim());
  const street = parts[0] ?? "";
  const apt = parts[1]?.match(/^(Apt|Unit|Suite)\b/i) ? parts[1] : "";
  const city = apt ? (parts[2] ?? "") : (parts[1] ?? "");
  const stateZip = apt ? (parts[3] ?? "") : (parts[2] ?? "");
  const [state, zip] = stateZip.split(/\s+/);
  return { street, apt, city, state: state ?? "", zip: zip ?? "" };
}

function statusStyles(status: AdminCustomerOrderStatus) {
  switch (status) {
    case "In Progress":
      return "bg-[#E8F1FB] text-[#3B7DC4]";
    case "Packing":
      return "bg-[#F0EBFA] text-[#7B5EA7]";
    case "Delivering":
      return "bg-[#FFF0E8] text-[#F57850]";
    case "Completed":
      return "bg-[#E8F5EC] text-[#2F8F4E]";
    case "Canceled":
      return "bg-[#FDECEC] text-[#E25B5B]";
    default:
      return "bg-[#F3F3F1] text-[#6B6B6B]";
  }
}

type SelectedOrder = {
  customer: AdminCustomer;
  order: AdminCustomerOrder;
};

const ORDER_ROW =
  "grid grid-cols-[148px_120px_112px_128px_minmax(24px,1fr)_84px_104px_52px] items-center gap-x-6 px-4";
const EDIT_LINK =
  "cursor-pointer text-[13px] font-semibold text-[#2165D4] hover:underline";
const GRID_ARROW =
  "grid grid-cols-[28px_96px_minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_40px_72px_56px_76px_88px_48px] items-center gap-x-3 px-4";

function mergeCustomerProfile(
  current: AdminCustomer,
  mapped: AdminCustomer,
): AdminCustomer {
  return {
    ...current,
    firstName: mapped.firstName,
    lastName: mapped.lastName,
    email: mapped.email,
    phone: mapped.phone,
    street: mapped.street,
    apt: mapped.apt,
    city: mapped.city,
    state: mapped.state,
    shortLocation: mapped.shortLocation,
    fullAddress: mapped.fullAddress,
    blocked: mapped.blocked,
    subscribed: mapped.subscribed,
    bottleCredit: mapped.bottleCredit ?? current.bottleCredit,
    zip: mapped.zip,
    deliveryDay: mapped.deliveryDay || current.deliveryDay,
    deliveryDayOverride:
      mapped.deliveryDayOverride ?? current.deliveryDayOverride,
    secondStreet: mapped.secondStreet ?? current.secondStreet,
    secondApt: mapped.secondApt ?? current.secondApt,
    secondCity: mapped.secondCity ?? current.secondCity,
    secondState: mapped.secondState ?? current.secondState,
    secondZip: mapped.secondZip ?? current.secondZip,
    secondDeliveryDay: mapped.secondDeliveryDay ?? current.secondDeliveryDay,
    secondDeliveryDayOverride:
      mapped.secondDeliveryDayOverride ?? current.secondDeliveryDayOverride,
    recordId: mapped.recordId ?? current.recordId,
    supportsSecondAddress: mapped.supportsSecondAddress,
    supportsDeliveryDayOverride: mapped.supportsDeliveryDayOverride,
  };
}

function customerFromForm(
  current: AdminCustomer,
  values: CustomerFormValues,
): AdminCustomer {
  const shortLocation = formatCityState(values.city, values.state);
  return {
    ...current,
    firstName: values.firstName || "N/A",
    lastName: values.lastName,
    email: values.email,
    phone: values.phone,
    street: values.street || undefined,
    apt: values.apt || undefined,
    city: values.city || undefined,
    state: values.state || undefined,
    zip: values.zip || undefined,
    deliveryDayOverride: values.deliveryDayOverride || undefined,
    secondStreet: values.secondStreet || undefined,
    secondApt: values.secondApt || undefined,
    secondCity: values.secondCity || undefined,
    secondState: values.secondState || undefined,
    secondZip: values.secondZip || undefined,
    secondDeliveryDayOverride: values.secondDeliveryDayOverride || undefined,
    shortLocation,
    fullAddress: formatFullAddress({
      street: values.street,
      apt: values.apt,
      city: values.city,
      state: values.state,
      zip: values.zip,
    }),
    blocked: values.blocked,
    subscribed: values.subscribed,
  };
}

function OrderDetailDrawer({
  selected,
  onClose,
}: {
  selected: SelectedOrder;
  onClose: () => void;
}) {
  const { packingByCode } = usePackingHandoff();
  const { customer, order: selectedOrder } = selected;
  const handoffNotes = packingByCode[selectedOrder.id]?.packingNotes?.trim();
  const order = {
    ...selectedOrder,
    packingNotes:
      selectedOrder.packingNotes?.trim() || handoffNotes || undefined,
  };
  const address = parseAddress(order.deliveryAddress || customer.fullAddress);

  return (
    <aside className="absolute top-[52px] right-0 bottom-0 z-30 flex w-full max-w-[600px] flex-col border-l border-[#00000014] bg-white">
      <div className="flex items-start justify-between border-b border-[#00000014] px-5 pt-3 pb-4">
        <div className="min-w-0 pr-3">
          <div className="flex flex-wrap items-center gap-2">
            <IdPill>{order.id}</IdPill>
            <span className="text-[12px] text-[#8A8A8A]">
              Ordered:{" "}
              <span className="text-[#111118]">
                {order.orderedAt ?? formatShortDate(order.orderDate)}
              </span>
            </span>
          </div>
          <h2 className="mt-2 text-[26px] font-semibold tracking-tight text-[#111118]">
            {customer.firstName} {customer.lastName}
          </h2>
          <div
            className={cn(
              "mt-2 inline-flex rounded-[6px] px-2 py-1 text-[12px] font-medium",
              order.paymentStatus === "Paid"
                ? "bg-[#E8F5EC] text-[#2F8F4E]"
                : "bg-[#F3F3F1] text-[#6B6B6B]",
            )}
          >
            Payment Status: {order.paymentStatus}
          </div>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="shrink-0 rounded-md p-1 text-[#A9A9A9] hover:bg-[#F5F5F3] hover:text-[#6B6B6B]"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-auto px-5 py-5">
        <section>
          <h3 className="mb-3 text-[13px] font-semibold text-[#111118]">
            Requested Items
          </h3>
          <div className="overflow-x-auto">
            <div className="min-w-[440px] overflow-hidden rounded-[12px] border border-[#EBEBEB] bg-white">
              <div
                className={cn(
                  "grid h-9 grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_44px_minmax(100px,1fr)_72px] items-center gap-2 border-b border-[#EBEBEB] bg-[#F9FAFB] px-4 text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase",
                )}
              >
                <div>Item</div>
                <div>Source</div>
                <div>Qty</div>
                <div>Unit Price</div>
                <div className="text-right">Total</div>
              </div>
              {order.items.map((item, index) => (
                <div
                  key={`${order.id}-${index}-${item.itemName}`}
                  className={cn(
                    "grid min-h-[30px] grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_44px_minmax(100px,1fr)_72px] items-center gap-2 border-b border-[#E5E7EB] bg-white px-4 py-1.5 text-[12px] text-[#111118]",
                  )}
                >
                  <div className="min-w-0 break-words">{item.itemName}</div>
                  <div
                    className={cn(
                      "min-w-0 break-words",
                      item.sourceName ? "text-[#111118]" : "text-[#9AA0A6]",
                    )}
                  >
                    {item.sourceName || "—"}
                  </div>
                  <div>{item.quantity}</div>
                  <div className="whitespace-nowrap">
                    <span>{currency(item.pricePerUnit)}</span>
                    {item.unit ? (
                      <span className="text-[#8A8A8A]"> / {item.unit}</span>
                    ) : null}
                  </div>
                  <div className="text-right font-bold">
                    {currency(item.totalPrice)}
                  </div>
                </div>
              ))}
              {order.bottleCreditApplied ? (
                <div className="flex h-[30px] items-center justify-between border-t border-[#E5E7EB] bg-white px-4 text-[13px] text-[#111118]">
                  <span>Bottle credit</span>
                  <span>-{currency(order.bottleCreditApplied)}</span>
                </div>
              ) : null}
              <div
                className={cn(
                  "flex h-[30px] items-center justify-between border-t border-[#E5E7EB] bg-white px-4 text-[#111118]",
                )}
              >
                <span className="text-[14px] font-semibold">Order Total</span>
                <span className="text-[18px] font-bold tracking-tight">
                  {currency(order.orderPrice)}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-6">
          <h3 className="mb-3 text-[13px] font-semibold text-[#111118]">
            Packing Information
          </h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                Packer Assigned
              </div>
              <div className="mt-1 text-[13px] text-[#99A1AF]">
                {order.packerAssigned ?? "—"}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                Cooler ID(s)
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(order.coolerIds ?? []).length ? (
                  order.coolerIds!.map((id) => <IdPill key={id}>{id}</IdPill>)
                ) : (
                  <span className="text-[13px] text-[#99A1AF]">—</span>
                )}
              </div>
            </div>
            {order.returnedBottles !== undefined ? (
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  Return Bottles
                </div>
                <div className="mt-1 text-[13px] text-[#99A1AF]">
                  {order.returnedBottles}
                </div>
              </div>
            ) : null}
          </div>
          {order.packingNotes?.trim() ? (
            <div className="mt-4">
              <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                Order Note
              </div>
              <p className="mt-1.5 text-[13px] leading-snug whitespace-pre-wrap text-[#111118]">
                {order.packingNotes.trim()}
              </p>
            </div>
          ) : null}
          {order.customerNotes?.trim() ? (
            <div className="mt-4">
              <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                Client Note
              </div>
              <p className="mt-1.5 text-[13px] leading-snug whitespace-pre-wrap text-[#111118]">
                {order.customerNotes.trim()}
              </p>
            </div>
          ) : null}
        </section>

        <section className="mt-6">
          <h3 className="mb-3 text-[13px] font-semibold text-[#111118]">
            Delivery Information
          </h3>
          <div className="mb-3 inline-flex rounded-[8px] bg-[#FFF0E8] px-2.5 py-1 text-[12px] font-medium text-[#E07A4F]">
            {formatDeliveryDate(order.deliveryDate)}
          </div>
          <div className="flex flex-col gap-3 bg-white">
            <div>
              <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                Street Address
              </div>
              <div className="mt-1 text-[13px] font-bold text-[#111118]">
                {address.street || "—"}
              </div>
            </div>
            <div className="grid grid-cols-4 gap-4">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  Apt / Unit
                </div>
                <div className="mt-1 text-[13px] font-bold text-[#111118]">
                  {address.apt || "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  City
                </div>
                <div className="mt-1 text-[13px] font-bold text-[#111118]">
                  {address.city || "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  State
                </div>
                <div className="mt-1 text-[13px] font-bold text-[#111118]">
                  {address.state || "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  Zip
                </div>
                <div className="mt-1 text-[13px] font-bold text-[#111118]">
                  {address.zip || customer.zip || "—"}
                </div>
              </div>
            </div>
          </div>
        </section>

        {customer.secondStreet || customer.secondZip ? (
          <section className="mt-6">
            <h3 className="mb-3 text-[13px] font-semibold text-[#111118]">
              Second Address Delivery Information
            </h3>
            {customer.secondDeliveryDay ? (
              <div className="mb-3 inline-flex rounded-[8px] bg-[#FFF0E8] px-2.5 py-1 text-[12px] font-medium text-[#E07A4F]">
                {customer.secondDeliveryDay}
              </div>
            ) : null}
            <div className="flex flex-col gap-3 bg-white">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                  Street Address
                </div>
                <div className="mt-1 text-[13px] font-bold text-[#111118]">
                  {customer.secondStreet || "—"}
                </div>
              </div>
              <div className="grid grid-cols-4 gap-4">
                <div>
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                    Apt / Unit
                  </div>
                  <div className="mt-1 text-[13px] font-bold text-[#111118]">
                    {customer.secondApt || "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                    City
                  </div>
                  <div className="mt-1 text-[13px] font-bold text-[#111118]">
                    {customer.secondCity || "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                    State
                  </div>
                  <div className="mt-1 text-[13px] font-bold text-[#111118]">
                    {customer.secondState || "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase">
                    Zip
                  </div>
                  <div className="mt-1 text-[13px] font-bold text-[#111118]">
                    {customer.secondZip || "—"}
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </aside>
  );
}

function CustomerOrdersPanel({
  customer,
  onViewOrder,
  loading = false,
}: {
  customer: AdminCustomer;
  onViewOrder: (customer: AdminCustomer, order: AdminCustomerOrder) => void;
  loading?: boolean;
}) {
  if (loading && customer.orders.length === 0) {
    return (
      <div
        className={cn("border-t border-[#00000014] bg-[#FBF9F9]", SUB_ROW_PAD)}
      >
        <AppLoader
          variant="section"
          label="Loading details"
          className="min-h-[96px] bg-transparent py-6"
        />
      </div>
    );
  }

  if (!customer.orders.length) {
    return (
      <div
        className={cn(
          "border-t border-[#00000014] bg-[#FBF9F9] py-8 text-center text-[13px] text-[#8A8A8A]",
          SUB_ROW_PAD,
        )}
      >
        No data found
      </div>
    );
  }

  return (
    <div className="relative border-t border-[#00000014] bg-[#F3F4F6]">
      {/* Mobile: stacked order cards */}
      <div className={cn("relative space-y-2 md:hidden", SUB_ROW_PAD)}>
        {customer.orders.map((order) => (
          <div
            key={order.id}
            role="button"
            tabIndex={0}
            onClick={() => onViewOrder(customer, order)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onViewOrder(customer, order);
              }
            }}
            className="cursor-pointer rounded-[10px] border border-[#00000014] bg-white p-3 hover:bg-[#F7F5F4]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold text-[#111118]">
                  {order.id}
                </div>
                <div className="mt-1 text-[12px] text-[#8A8A8A]">
                  Ordered {formatShortDate(order.orderDate)} · Delivery{" "}
                  {formatShortDate(order.deliveryDate)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[13px] font-semibold text-[#111118]">
                  {currency(order.orderPrice)}
                </div>
                <span className="mt-1 inline-flex h-10 items-center px-1 text-[13px] font-medium text-[#155DFC]">
                  View
                </span>
              </div>
            </div>
            <div className="mt-2">
              <span
                className={cn(
                  "inline-flex rounded-[6px] px-2 py-0.5 text-[11px] font-medium",
                  statusStyles(order.status),
                )}
              >
                {order.status}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop: nested table left edge aligns to expand-arrow center */}
      <div className="relative hidden md:block">
        <ScrollTable minWidth={760} bare>
          <div
            className={cn(
              ORDER_ROW,
              TABLE_HEADER,
              "h-9 border-b border-[#00000014] bg-[#F3F4F6]",
            )}
          >
            <div>Order ID</div>
            <div>Order Date</div>
            <div>Delivery</div>
            <div>Status</div>
            <div aria-hidden />
            <div>Total</div>
            <div className="whitespace-nowrap">Credits Earned</div>
            <div className="text-right">View</div>
          </div>
          {customer.orders.map((order) => {
            const timeLabel = order.orderedAt
              ? order.orderedAt.replace(/^.*,\s*/, "").trim()
              : "";
            return (
              <div
                key={order.id}
                role="button"
                tabIndex={0}
                onClick={() => onViewOrder(customer, order)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onViewOrder(customer, order);
                  }
                }}
                className={cn(
                  ORDER_ROW,
                  "cursor-pointer border-b border-[#00000014] bg-[#F3F4F6] py-2.5 text-[13px] text-[#111118] last:border-b-0 hover:bg-[#E9EBEF]",
                )}
              >
                <IdPill>{order.id}</IdPill>
                <div>
                  <div>{formatShortDate(order.orderDate)}</div>
                  {timeLabel ? (
                    <div className="mt-0.5 text-[11px] leading-none text-[#8A8A8A]">
                      {timeLabel}
                    </div>
                  ) : null}
                </div>
                <div>{formatShortDate(order.deliveryDate)}</div>
                <div>
                  <span
                    className={cn(
                      "inline-flex rounded-[6px] px-2 py-0.5 text-[11px] font-medium",
                      statusStyles(order.status),
                    )}
                  >
                    {order.status}
                  </span>
                </div>
                <div aria-hidden />
                <div className="font-semibold">
                  {currency(order.orderPrice)}
                </div>
                <div className="font-semibold">
                  {creditLabel(order.bottleCreditEarned)}
                </div>
                <div className="text-right text-[13px] font-medium text-[#155DFC]">
                  View
                </div>
              </div>
            );
          })}
        </ScrollTable>
      </div>
    </div>
  );
}

function CustomerTable({
  customers,
  expandedId,
  detailLoadingId,
  canViewDetails = true,
  canEdit = false,
  onToggle,
  onEdit,
  onViewOrder,
}: {
  customers: AdminCustomer[];
  expandedId: string | null;
  detailLoadingId: string | null;
  canViewDetails?: boolean;
  canEdit?: boolean;
  onToggle: (id: string) => void;
  onEdit: (customer: AdminCustomer) => void;
  onViewOrder: (customer: AdminCustomer, order: AdminCustomerOrder) => void;
}) {
  if (!customers.length) {
    return (
      <div className="rounded-[12px] border border-[#00000014] bg-white px-4 py-8 text-center text-[13px] text-[#8A8A8A]">
        No customers found
      </div>
    );
  }

  const grid = GRID_ARROW;

  return (
    <>
      {/* Mobile cards */}
      <div className="space-y-2 md:hidden">
        {customers.map((customer) => {
          const open = canViewDetails && expandedId === customer.id;
          return (
            <div
              key={customer.id}
              className="overflow-hidden rounded-[12px] border border-[#00000014] bg-white"
            >
              <div className="flex w-full items-start gap-3 p-3.5">
                <button
                  type="button"
                  aria-label={open ? "Collapse" : "Expand"}
                  onClick={() => {
                    if (canViewDetails) onToggle(customer.id);
                  }}
                  className="mt-1 shrink-0"
                >
                  <ChevronRight
                    size={14}
                    className={cn(
                      "text-[#B0B0B0] transition-transform",
                      open && "rotate-90 text-[#F57850]",
                    )}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (canViewDetails) onToggle(customer.id);
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <IdPill>{customer.id}</IdPill>
                    <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-[#111118]">
                      {customer.firstName} {customer.lastName}
                      {customer.flagged ? (
                        <Flag
                          size={12}
                          className="text-[#111118]"
                          strokeWidth={1.75}
                        />
                      ) : null}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[12px] whitespace-nowrap text-[#6B6B6B]">
                    {customer.phone}
                  </div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[12px] text-[#8A8A8A]">
                    <LocationHover
                      className="min-w-0 text-[12px] text-[#8A8A8A]"
                      fullAddress={resolveFullAddress(
                        customer.fullAddress,
                        customer.shortLocation,
                      )}
                    >
                      {customer.shortLocation}
                    </LocationHover>
                    <span className="shrink-0">
                      · {customer.orderQuantity} orders
                    </span>
                    {customer.bottleCredit ? (
                      <span className="shrink-0 text-[#1C5752]">
                        · {currency(customer.bottleCredit)} credit
                      </span>
                    ) : null}
                  </div>
                </button>
                <div className="shrink-0 text-right">
                  <div className="text-[14px] font-semibold text-[#111118]">
                    {currency(customer.lifetimeTotal)}
                  </div>
                  <div className="mt-1">
                    <span className="inline-flex rounded-full bg-[#E7F2EA] px-2 py-0.5 text-[11px] font-semibold text-[#1C5752]">
                      {dayAbbrev(customer.deliveryDay)}
                    </span>
                  </div>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => onEdit(customer)}
                      className={cn(EDIT_LINK, "mt-2")}
                      aria-label={`Edit ${customer.firstName} ${customer.lastName}`}
                    >
                      Edit
                    </button>
                  ) : null}
                </div>
              </div>
              {open ? (
                <CustomerOrdersPanel
                  customer={customer}
                  loading={detailLoadingId === customer.id}
                  onViewOrder={onViewOrder}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Desktop table — grow with rows so the page scroll hits the sentinel */}
      <div className="hidden md:block">
        <ScrollTable minWidth="100%">
          <div>
            <div
              className={cn(
                grid,
                PINNED_HEADER,
                TABLE_HEADER,
                "h-10 border-b border-[#00000014]",
              )}
            >
              <div className="min-w-0" />
              <div className="min-w-0 whitespace-nowrap">ID</div>
              <div className="min-w-0 whitespace-nowrap">Customer</div>
              <div className="min-w-0 whitespace-nowrap">Email</div>
              <div className="min-w-0 whitespace-nowrap">Phone</div>
              <div className="min-w-0 whitespace-nowrap">Address</div>
              <div className="min-w-0 whitespace-nowrap">Orders</div>
              <div className="min-w-0 whitespace-nowrap">Total</div>
              <div className="min-w-0 whitespace-nowrap">Credits</div>
              <div className="min-w-0 whitespace-nowrap">Last Order</div>
              <div className="min-w-0 whitespace-nowrap">Delivery Day</div>
              <div className="min-w-0" />
            </div>

            {customers.map((customer, index) => {
              const open = canViewDetails && expandedId === customer.id;
              const isLast = index === customers.length - 1;

              return (
                <div key={customer.id} className="contents">
                  <div
                    className={cn(
                      grid,
                      "py-[10px]",
                      !isLast || open ? "border-b border-[#00000014]" : "",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={open ? "Collapse" : "Expand"}
                      aria-expanded={open}
                      onClick={() => {
                        if (canViewDetails) onToggle(customer.id);
                      }}
                      className="relative z-[1] flex justify-self-start"
                    >
                      <ChevronRight
                        size={14}
                        className={cn(
                          "text-[#B0B0B0] transition-transform",
                          open && "rotate-90 text-[#F57850]",
                        )}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (canViewDetails) onToggle(customer.id);
                      }}
                      className="text-left"
                    >
                      <IdPill>{customer.id}</IdPill>
                    </button>

                    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-[13px] font-semibold text-[#111118]">
                      <span className="truncate">
                        {customer.firstName} {customer.lastName}
                      </span>
                      {customer.flagged ? (
                        <Flag
                          size={12}
                          className="shrink-0 text-[#111118]"
                          strokeWidth={1.75}
                        />
                      ) : null}
                    </div>

                    <div className="min-w-0 truncate text-[13px] text-[#111118]">
                      {customer.email}
                    </div>
                    <div className="min-w-0 truncate text-[13px] text-[#111118]">
                      {customer.phone}
                    </div>
                    <LocationHover
                      className="min-w-0 truncate text-[13px] text-[#111118]"
                      label="Address"
                      fullAddress={resolveFullAddress(
                        customer.fullAddress,
                        customer.shortLocation,
                      )}
                    >
                      {customer.shortLocation}
                    </LocationHover>
                    <div className="text-[13px] text-[#111118]">
                      {customer.orderQuantity}
                    </div>
                    <div className="text-[13px] font-semibold text-[#111118]">
                      {currency(customer.lifetimeTotal)}
                    </div>
                    <div className="text-[13px] font-semibold text-[#111118]">
                      {creditLabel(customer.bottleCredit)}
                    </div>
                    <div className="text-[13px] text-[#111118]">
                      {formatShortDate(customer.lastOrderedDate)}
                    </div>
                    <div>
                      <span className="inline-flex rounded-full bg-[#E7F2EA] px-2.5 py-0.5 text-[12px] font-semibold text-[#1C5752]">
                        {dayAbbrev(customer.deliveryDay)}
                      </span>
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => onEdit(customer)}
                        className={cn(EDIT_LINK, "justify-self-end")}
                        aria-label={`Edit ${customer.firstName} ${customer.lastName}`}
                      >
                        Edit
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>

                  {open ? (
                    <div className="col-span-full">
                      <CustomerOrdersPanel
                        customer={customer}
                        loading={detailLoadingId === customer.id}
                        onViewOrder={onViewOrder}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </ScrollTable>
      </div>
    </>
  );
}

export default function CustomersPage() {
  useDocumentTitle("Customers");
  const { sessionPermissions } = useRolesUsers();
  const canViewDetails = sessionPermissions.customersViewDetails;
  const canEdit = sessionPermissions.customersEdit;

  const { notifyApiError, showSuccess } = useApiFeedback();
  const apiConfigured = isApiConfigured();
  const [customers, setCustomers] = useState(() =>
    apiConfigured ? [] : ADMIN_CUSTOMERS,
  );
  const [loading, setLoading] = useState(apiConfigured);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [zipFilter, setZipFilter] = useState("");
  const [orderCountFilter, setOrderCountFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedOrder | null>(null);
  const [editing, setEditing] = useState<AdminCustomer | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const editRequestRef = useRef(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_LIMIT);
  const [total, setTotal] = useState(() =>
    apiConfigured ? 0 : ADMIN_CUSTOMERS.length,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const listFetchGen = useRef(0);
  const orderDetails = useRef(new Map<string, ApiOrder>());
  const loadedCustomerOrders = useRef(new Set<string>());
  const customersRef = useRef(customers);
  customersRef.current = customers;

  // Restart the list when server search changes so the fetch runs once at page 1.
  const [searchForPage, setSearchForPage] = useState(debouncedQuery);
  const filterKey = `${debouncedQuery}|${zipFilter}|${orderCountFilter}`;
  if (filterKey !== searchForPage) {
    setSearchForPage(filterKey);
    setPage(1);
    setExpandedId(null);
    setSelected(null);
    loadedCustomerOrders.current.clear();
    if (apiConfigured) setCustomers([]);
  }

  // Refresh the shared standard-orders cache on mount and when search changes,
  // not on every page fetch, so expanding a customer reuses it.
  useEffect(() => {
    if (!apiConfigured) return;
    standardOrdersPromise = null;
  }, [apiConfigured, debouncedQuery]);

  useEffect(() => {
    if (!apiConfigured) return;
    const fetchGen = ++listFetchGen.current;
    const clientFiltersActive = Boolean(zipFilter || orderCountFilter);
    setLoading(true);

    const request = clientFiltersActive
      ? collectPaginated((nextPage, limit) =>
          usersApi.list({
            page: nextPage,
            limit,
            role: "customer",
            ...(debouncedQuery ? { search: debouncedQuery } : {}),
          }),
        ).then((items) => ({ items, total: items.length }))
      : usersApi.list({
          page,
          limit: pageSize,
          role: "customer",
          ...(debouncedQuery ? { search: debouncedQuery } : {}),
        });

    void request
      .then((result) => {
        if (fetchGen !== listFetchGen.current) return;
        const mapped = result.items.map(mapApiUserToAdminCustomer);
        setCustomers((current) => {
          const previousOrders = new Map(
            current.map((customer) => [customer.id, customer.orders]),
          );
          return mapped.map((customer) => ({
            ...customer,
            orders: previousOrders.get(customer.id) ?? [],
          }));
        });
        setTotal(result.total);
      })
      .catch((error) => {
        if (fetchGen !== listFetchGen.current) return;
        notifyApiError(error, "Failed to load customers.");
      })
      .finally(() => {
        if (fetchGen !== listFetchGen.current) return;
        setLoading(false);
        setLoadingMore(false);
      });
  }, [
    apiConfigured,
    debouncedQuery,
    notifyApiError,
    orderCountFilter,
    page,
    pageSize,
    zipFilter,
  ]);

  useEffect(() => {
    if (!apiConfigured || !expandedId) return;
    if (loadedCustomerOrders.current.has(expandedId)) return;
    const customer = customersRef.current.find((row) => row.id === expandedId);
    if (!customer) return;
    let cancelled = false;
    setDetailLoadingId(expandedId);
    void loadStandardOrders()
      .then((orders) => {
        if (cancelled) return;
        const mine = orders
          .filter((order) => orderBelongsToCustomer(order, customer))
          .map((order, index) => mapApiOrderToCustomerOrder(order, index))
          .sort((left, right) => right.orderDate.localeCompare(left.orderDate));
        loadedCustomerOrders.current.add(expandedId);
        setCustomers((current) =>
          current.map((row) =>
            row.id === expandedId ? { ...row, orders: mine } : row,
          ),
        );
      })
      .catch((error) => {
        if (!cancelled)
          notifyApiError(error, "Failed to load customer orders.");
      })
      .finally(() => {
        if (!cancelled) {
          setDetailLoadingId((current) =>
            current === expandedId ? null : current,
          );
        }
      });
    return () => {
      cancelled = true;
      setDetailLoadingId((current) =>
        current === expandedId ? null : current,
      );
    };
  }, [apiConfigured, expandedId, notifyApiError]);

  const selectedOrderRecordId = selected?.order.recordId;
  const selectedOrderKey = selected?.order.id;

  useEffect(() => {
    if (
      !apiConfigured ||
      !selectedOrderRecordId ||
      !isUuid(selectedOrderRecordId) ||
      !selectedOrderKey
    ) {
      return;
    }
    if (orderDetails.current.has(selectedOrderRecordId)) return;
    let cancelled = false;
    void ordersApi
      .getById(selectedOrderRecordId)
      .then((order) => {
        if (cancelled) return;
        orderDetails.current.set(selectedOrderRecordId, order);
        setSelected((current) =>
          current && current.order.id === selectedOrderKey
            ? { ...current, order: applyOrderDetail(order, current.order) }
            : current,
        );
      })
      .catch((error) => {
        if (!cancelled) notifyApiError(error, "Failed to load order details.");
      });
    return () => {
      cancelled = true;
    };
  }, [apiConfigured, notifyApiError, selectedOrderKey, selectedOrderRecordId]);

  const zipOptions = useMemo(
    () =>
      Array.from(
        new Set(customers.map((customer) => customer.zip).filter(Boolean)),
      ).sort() as string[],
    [customers],
  );

  const filtered = useMemo(() => {
    return customers.filter((customer) =>
      matchesCustomerListFilters(customer, {
        query: debouncedQuery,
        applyQuery: !apiConfigured,
        zipFilter,
        orderCountFilter,
      }),
    );
  }, [apiConfigured, customers, debouncedQuery, orderCountFilter, zipFilter]);

  const localWindow = usePagedList(
    filtered,
    `${debouncedQuery}|${zipFilter}|${orderCountFilter}`,
  );
  const clientFiltersActive = Boolean(zipFilter || orderCountFilter);
  const visibleCustomers =
    apiConfigured && !clientFiltersActive ? filtered : localWindow.visible;

  function openOrder(customer: AdminCustomer, order: AdminCustomerOrder) {
    // Reuse detail fetched on an earlier open of this order.
    const detail = order.recordId
      ? orderDetails.current.get(order.recordId)
      : undefined;
    setSelected({
      customer,
      order: detail ? applyOrderDetail(detail, order) : order,
    });
  }

  function closeEdit() {
    if (editSaving) return;
    editRequestRef.current += 1;
    setEditing(null);
    setEditLoading(false);
  }

  function openEdit(customer: AdminCustomer) {
    const requestId = ++editRequestRef.current;
    setEditing(customer);
    const pathId = recordRef(customer);
    if (!apiConfigured || !pathId) {
      setEditLoading(false);
      return;
    }
    setEditLoading(true);
    void usersApi
      .getById(pathId)
      .then((remote) => {
        if (requestId !== editRequestRef.current) return;
        const mapped = mapApiUserToAdminCustomer(remote, 0);
        setEditing((current) =>
          current?.id === customer.id
            ? mergeCustomerProfile(current, mapped)
            : current,
        );
        setCustomers((current) =>
          current.map((row) =>
            row.id === customer.id ? mergeCustomerProfile(row, mapped) : row,
          ),
        );
      })
      .catch((error) => {
        if (requestId !== editRequestRef.current) return;
        notifyApiError(error, "Failed to load customer details.");
      })
      .finally(() => {
        if (requestId !== editRequestRef.current) return;
        setEditLoading(false);
      });
  }

  async function saveCustomer(values: CustomerFormValues) {
    if (!editing) return;
    const snapshot = editing;
    const nextCustomer = customerFromForm(snapshot, values);
    setEditSaving(true);
    setCustomers((current) =>
      current.map((row) => (row.id === snapshot.id ? nextCustomer : row)),
    );

    if (!apiConfigured) {
      setEditing(null);
      setEditSaving(false);
      showSuccess("Customer updated.");
      return;
    }

    const pathId = recordRef(snapshot);
    if (!pathId) {
      setCustomers((current) =>
        current.map((row) => (row.id === snapshot.id ? snapshot : row)),
      );
      setEditSaving(false);
      notifyApiError(
        new Error("This customer is not linked to a server record."),
        "Failed to update customer.",
      );
      return;
    }

    const name = [values.firstName, values.lastName].filter(Boolean).join(" ");
    const previous = customerFormFromRecord(snapshot);
    try {
      const updated = await usersApi.update(pathId, {
        name,
        firstName: values.firstName,
        lastName: values.lastName,
        phoneNumber: values.phone,
        address: values.street,
        aptUnit: values.apt,
        city: values.city,
        state: values.state,
        // Customer ZIP updates are checked against the delivery list.
        ...(values.zip !== previous.zip.trim() ? { zipCode: values.zip } : {}),
        // Only send fields the server stores; it silently drops unknown keys.
        // Empty second-address fields clear the value on the server.
        ...(snapshot.supportsSecondAddress !== false
          ? {
              secondAddress: values.secondStreet || null,
              secondAptUnit: values.secondApt || null,
              secondCity: values.secondCity || null,
              secondState: values.secondState || null,
              secondZipCode: values.secondZip || null,
            }
          : {}),
        ...(snapshot.supportsDeliveryDayOverride !== false
          ? {
              deliveryDayOverride: values.deliveryDayOverride || null,
              secondDeliveryDayOverride:
                values.secondDeliveryDayOverride || null,
            }
          : {}),
      });
      const mapped = mergeCustomerProfile(
        nextCustomer,
        mapApiUserToAdminCustomer(updated, 0),
      );
      setCustomers((current) =>
        current.map((row) => (row.id === snapshot.id ? mapped : row)),
      );
      setEditing(null);
      showSuccess("Customer updated.");
    } catch (error) {
      setCustomers((current) =>
        current.map((row) => (row.id === snapshot.id ? snapshot : row)),
      );
      notifyApiError(error, "Failed to update customer.");
    } finally {
      setEditSaving(false);
    }
  }

  const active = visibleCustomers.filter((customer) => !customer.blocked);
  const inactive = visibleCustomers.filter((customer) => customer.blocked);

  const serverPagedList = apiConfigured && !clientFiltersActive;
  const paginationTotal = serverPagedList ? total : localWindow.total;
  const paginationPage = serverPagedList ? page : localWindow.page;
  const activeCount = paginatedListTotal(
    serverPagedList,
    total,
    active.length,
    inactive.length,
  );
  /** Inactive/blocked users only appear in loaded pages; API does not split `total`. */
  const inactiveCount = inactive.length;

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Customers"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
            />

            <Select
              value={zipFilter}
              onChange={setZipFilter}
              className="w-full sm:w-[150px]"
              aria-label="By Zip Code"
              options={[
                { value: "", label: "By Zip Code" },
                ...zipOptions.map((zip) => ({ value: zip, label: zip })),
              ]}
            />

            <Select
              value={orderCountFilter}
              onChange={setOrderCountFilter}
              className="w-full sm:w-[170px]"
              aria-label="All Order Counts"
              options={[
                { value: "", label: "All Order Counts" },
                { value: "1-10", label: "1–10 orders" },
                { value: "11-20", label: "11–20 orders" },
                { value: "21+", label: "21+ orders" },
              ]}
            />

            <ExportButton
              entityLabel="customers"
              recordCount={
                !apiConfigured || zipFilter || orderCountFilter
                  ? filtered.length
                  : total
              }
              filtersActive={Boolean(
                query.trim() || zipFilter || orderCountFilter,
              )}
              onExport={async (request: ExportRequest) => {
                const filename = exportFilename(
                  request.scope === "all" ? "customers-all" : "customers",
                );
                // Order-count ranges are client-only; use the server CSV otherwise.
                const needsClientOrderCountFilter =
                  request.scope === "filtered" && Boolean(orderCountFilter);

                if (apiConfigured && !needsClientOrderCountFilter) {
                  await downloadListExport(
                    "/users",
                    {
                      role: "customer",
                      ...(request.scope === "filtered" && debouncedQuery
                        ? { search: debouncedQuery }
                        : {}),
                      ...(request.scope === "filtered" && zipFilter
                        ? { location: zipFilter }
                        : {}),
                    },
                    request.format,
                    filename,
                  );
                  return;
                }

                let source = customers;
                if (apiConfigured) {
                  const users = await collectPaginated((page, limit) =>
                    usersApi.list({
                      page,
                      limit,
                      role: "customer",
                      ...(request.scope === "filtered" && debouncedQuery
                        ? { search: debouncedQuery }
                        : {}),
                    }),
                  );
                  source = users.map((user, index) =>
                    mapApiUserToAdminCustomer(user, index),
                  );
                }
                const rows =
                  request.scope === "all"
                    ? source
                    : source.filter((customer) =>
                        matchesCustomerListFilters(customer, {
                          query: debouncedQuery,
                          applyQuery: !apiConfigured,
                          zipFilter,
                          orderCountFilter,
                        }),
                      );
                downloadCustomersCsv(rows, filename);
              }}
              className="w-full sm:ml-auto sm:w-auto"
            />
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFA]">
        <div className="min-h-0 flex-1 overflow-auto px-4 py-5 md:px-7 md:py-5">
          {loading && customers.length === 0 ? (
            <AppLoader variant="table" label="Loading customers" />
          ) : (
            <>
              <section className="mb-6">
                <h2 className="mb-3 text-[15px] font-semibold text-[#111118]">
                  Active{" "}
                  <span className="font-semibold text-[#6B7180]">
                    ({activeCount})
                  </span>
                </h2>
                <CustomerTable
                  customers={active}
                  expandedId={expandedId}
                  detailLoadingId={detailLoadingId}
                  canViewDetails={canViewDetails}
                  canEdit={canEdit}
                  onToggle={(id) =>
                    setExpandedId((current) => (current === id ? null : id))
                  }
                  onEdit={openEdit}
                  onViewOrder={openOrder}
                />
              </section>

              <section>
                <h2 className="mb-3 text-[15px] font-semibold text-[#111118]">
                  Inactive{" "}
                  <span className="font-semibold text-[#6B7180]">
                    ({inactiveCount})
                  </span>
                </h2>
                <CustomerTable
                  customers={inactive}
                  expandedId={expandedId}
                  detailLoadingId={detailLoadingId}
                  canViewDetails={canViewDetails}
                  canEdit={canEdit}
                  onToggle={(id) =>
                    setExpandedId((current) => (current === id ? null : id))
                  }
                  onEdit={openEdit}
                  onViewOrder={openOrder}
                />
              </section>

              <PaginationBar
                page={paginationPage}
                total={paginationTotal}
                pageSize={serverPagedList ? pageSize : localWindow.pageSize}
                disabled={loading || loadingMore}
                onPageChange={(nextPage) => {
                  if (serverPagedList) setPage(nextPage);
                  else localWindow.setPage(nextPage);
                }}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                  localWindow.setPageSize(nextSize);
                }}
              />
            </>
          )}
        </div>
      </div>

      {selected ? (
        <OrderDetailDrawer
          selected={selected}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <EditCustomerModal
        open={Boolean(editing)}
        customer={editing}
        loading={editLoading}
        saving={editSaving}
        onClose={closeEdit}
        onSave={saveCustomer}
      />
    </div>
  );
}
