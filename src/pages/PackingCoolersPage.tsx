import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from "lucide-react";

import { DeliveryDateCalendar } from "@/components/orders/DeliveryDateCalendar";
import { Header } from "@/components/layout/AdminHeader";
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
import { LocationHover } from "@/components/shared/LocationHover";
import { IdPill } from "@/components/ui/Badge";
import { AppLoader } from "@/components/ui/AppLoader";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { usePackingHandoff } from "@/context/PackingHandoffContext";
import { getSessionPermissionNames } from "@/lib/auth";
import { grantsApiPermissions } from "@/utils/rolePermissions";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useIsMdUp } from "@/hooks/useMediaQuery";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useFloatingMenu } from "@/hooks/useFloatingMenu";
import { usePagedList } from "@/hooks/usePagedList";
import { useWeekChipWindow } from "@/hooks/useWeekChipWindow";
import { PaginationBar } from "@/components/ui/PaginationBar";
import {
  categoryForItem,
  createPackingOrders,
  PACKING_COOLERS,
  sourcesForItem,
} from "@/data/packingInventory";
import {
  ApiError,
  coolersApi,
  distributorsApi,
  collectPaginated,
  inventoryApi,
  isApiConfigured,
  itemsApi,
  ordersApi,
  productsApi,
  sourcesApi,
} from "@/lib/api";
import type { ApiOrder, ApiOrderCooler } from "@/lib/api/types";
import type {
  PackingCoolerOption,
  PackingHandoffUpdate,
  PackingLine,
  PackingOrder,
  PackingPick,
  PackingSourceOption,
} from "@/types/packing";
import { cn } from "@/utils/cn";
import {
  orderCustomerName,
  orderModelId,
  orderRecordId,
} from "@/lib/api/mappers";
import { isUuid } from "@/utils/entityIds";
import { floatingMenuStyle } from "@/utils/floatingMenu";
import { readPackingDraft, readPackingNotes } from "@/utils/orderDetail";
import {
  deliveryDateIdFromValue,
  formatExpectedDelivery,
  formatTodayLabel,
  earliestCarouselChipId,
  parseDeliveryDateId,
  shiftCustomerDeliveryDateId,
  toDeliveryDateId,
  upcomingCustomerDeliveryDate,
  CUSTOMER_DELIVERY_WEEKDAYS,
} from "@/utils/deliveryCalendar";
import {
  lineAllocation,
  lineInStockTotal,
  packingLineSummary,
  pickTotal,
  picksFromOrderItem,
  samePicks,
} from "@/utils/packingPicks";
import {
  buildPackingCatalog,
  orderLineOptions,
  packingParties,
  productItemIdMap,
  type PackingCatalog,
} from "@/utils/packingSources";

import {
  displayOperationalTimestamp,
  formatOperationalTimestamp,
} from "@/utils/packingTime";

const ORANGE = "#F57850";
const PACKED_GREEN = "#3AA149";
const LINK_BLUE = "#2165D4";
const MUTED_HEADER =
  "text-[11px] font-semibold tracking-[0.06em] text-[#2E2E2E] uppercase";

type PackOrder = PackingOrder;

type SourceOption = PackingSourceOption;

const COOLER_PLACEHOLDER = "Cooler";

const SOURCE_PANEL_WIDTH = 760;

/** Format like `7/29/26, 8:45am`. */
function formatPackTimestamp(date = new Date()): string {
  return formatOperationalTimestamp(date);
}

const OFFLINE_CATALOG: PackingCatalog = {
  optionsFor(line) {
    const name = line.name?.trim() || "N/A";
    return {
      category: categoryForItem(name),
      options: sourcesForItem(name),
    };
  },
};

function coolerToken(entry: ApiOrderCooler | string | null | undefined) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  return entry.coolerCode?.trim() || entry.id?.trim() || "";
}

function orderCoolerTokens(order: ApiOrder) {
  const tokens = [
    ...(order.coolers ?? []).map(coolerToken),
    coolerToken(order.cooler),
    order.coolerCode?.trim() || "",
    order.coolerId?.trim() || "",
  ].filter(Boolean);
  return [...new Set(tokens)];
}

function displayCooler(token: string, labels: ReadonlyMap<string, string>) {
  return labels.get(token) ?? token;
}

function coolerUuid(token: string, options: PackingCoolerOption[]) {
  const match = options.find(
    (option) => option.id === token || option.label === token,
  );
  if (match && isUuid(match.id)) return match.id;
  return isUuid(token) ? token : "";
}

function coolerCodeForSave(token: string, options: PackingCoolerOption[]) {
  const match = options.find(
    (option) => option.id === token || option.label === token,
  );
  return match?.label || token;
}

type LineWrite = {
  productId: string;
  coolerId: string;
  picks: PackingPick[];
};

function sameCoolerIds(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function chosenCoolers(ids: readonly string[] | undefined) {
  return (ids ?? []).filter(coolerAssigned);
}

/**
 * Lines whose cooler, fridge split, or packed state differ from what the
 * server has. Returns an error message instead when a line can't be sent.
 */
function orderCoolerToken(order: PackOrder) {
  return chosenCoolers(order.coolerIds)[0] ?? "";
}

function lineWrites(
  original: PackingLine[],
  next: PackingLine[],
  order: PackOrder,
  coolerOptions: PackingCoolerOption[],
): LineWrite[] | string {
  const writes: LineWrite[] = [];
  const orderCooler = coolerUuid(orderCoolerToken(order), coolerOptions);
  for (const item of next) {
    if (!item.packed) continue;
    const base = original.find((entry) => entry.id === item.id);
    const picks = lineAllocation(item);
    const unchanged = base?.packed && samePicks(lineAllocation(base), picks);
    if (unchanged) continue;

    const productId = item.catalogItemId.trim();
    const coolerId = orderCooler;
    if (!isUuid(productId)) return `"${item.name}" has no server product id.`;
    if (!coolerId)
      return `Select a cooler for this order before packing items.`;
    if (!picks.length) return `"${item.name}" has no fridge selected.`;
    if (pickTotal(picks) !== item.qty) {
      return `"${item.name}" picks must add up to ${item.qty}.`;
    }
    for (const pick of picks) {
      if (!isUuid(pick.inventoryRecordId)) {
        return `"${item.name}" has no inventory lot selected.`;
      }
      const option = item.options.find(
        (entry) => entry.inventoryRecordId === pick.inventoryRecordId,
      );
      const stock = option?.quantity;
      if (stock != null && pick.quantity > stock) {
        const place = option?.location || "That fridge";
        return `${place} only has ${stock} for "${item.name}".`;
      }
    }
    writes.push({ productId, coolerId, picks });
  }
  return writes;
}

function coolerAssigned(coolerId: string) {
  return Boolean(coolerId) && coolerId !== COOLER_PLACEHOLDER;
}

function effectiveCoolerLabels(
  _item: PackingLine,
  order: PackOrder,
  _coolerOptions: PackingCoolerOption[],
) {
  return chosenCoolers(order.coolerIds);
}

function itemReady(
  item: PackingLine,
  order: PackOrder,
  coolerOptions: PackingCoolerOption[],
) {
  const picks = lineAllocation(item);
  return (
    picks.length > 0 &&
    pickTotal(picks) === item.qty &&
    effectiveCoolerLabels(item, order, coolerOptions).length > 0 &&
    item.packed
  );
}

function maxTakeForLine(item: PackingLine, take: number) {
  const allocation = lineAllocation(item);
  const primaryId =
    allocation[0]?.inventoryRecordId ||
    item.selected?.inventoryRecordId?.trim() ||
    "";
  const option = primaryId
    ? item.options.find((entry) => entry.inventoryRecordId === primaryId)
    : undefined;
  const stockCap =
    option?.quantity != null ? option.quantity : lineInStockTotal(item);
  let capped = Math.max(0, Math.min(Math.round(take), item.qty));
  if (stockCap != null) capped = Math.min(capped, stockCap);
  return capped;
}

function mergeHandoffLineDraft(
  serverLine: PackingLine,
  draft?: PackingLine,
): PackingLine {
  if (!draft || serverLine.packed) {
    return { ...serverLine, coolerIds: [] };
  }
  return {
    ...serverLine,
    coolerIds: [],
    picks: draft.picks?.length ? draft.picks : serverLine.picks,
    selected: draft.selected ?? serverLine.selected,
    packed: serverLine.packed,
  };
}

function applyHandoff(
  order: PackOrder,
  handoff: PackingHandoffUpdate | undefined,
): PackOrder {
  if (!handoff) return order;
  // Server orders store each line's cooler, lot, and packed flag.
  const serverBacked = Boolean(order.recordId);
  const draftById = new Map(
    (handoff.items ?? []).map((item) => [item.id, item]),
  );
  const items = (
    !serverBacked && handoff.items?.length ? handoff.items : order.items
  ).map((item) => {
    const merged =
      serverBacked && draftById.size
        ? mergeHandoffLineDraft(item, draftById.get(item.id))
        : item;
    return { ...merged, coolerIds: [] };
  });
  const coolerIds = handoff.coolerIds?.length
    ? handoff.coolerIds
    : order.coolerIds;
  return {
    ...order,
    items,
    itemCount: items.length,
    packingStartedAt: handoff.packingStartedAt ?? order.packingStartedAt,
    packedAt: handoff.coolerReadyAt ?? handoff.packedAt ?? order.packedAt,
    loadedAt: handoff.loadedAt ?? order.loadedAt,
    coolerIds,
    packingNotes: handoff.packingNotes ?? order.packingNotes,
    packingDraft: order.packingDraft,
    packerId:
      handoff.packerId === null
        ? undefined
        : (handoff.packerId ?? order.packerId),
    packerName:
      handoff.packerId === null
        ? undefined
        : handoff.packerName || order.packerName,
  };
}
function isDraftDirty(original: PackOrder, draft: PackOrder): boolean {
  if (original.items.length !== draft.items.length) return true;
  if (
    !sameCoolerIds(
      chosenCoolers(original.coolerIds),
      chosenCoolers(draft.coolerIds),
    )
  ) {
    return true;
  }
  if ((original.packingNotes ?? "") !== (draft.packingNotes ?? "")) return true;
  return draft.items.some((item, index) => {
    const base = original.items[index];
    if (!base) return true;
    return (
      item.packed !== base.packed ||
      !samePicks(lineAllocation(item), lineAllocation(base))
    );
  });
}

const PICK_COLUMNS =
  "grid grid-cols-[minmax(0,1.05fr)_minmax(0,1.05fr)_108px_64px_72px_minmax(88px,0.8fr)] items-center gap-x-3";

function SourcePicker({
  anchor,
  options,
  orderedQty,
  picks,
  onApply,
  onClose,
}: {
  anchor: HTMLElement;
  options: SourceOption[];
  orderedQty: number;
  picks: PackingPick[];
  onApply: (picks: PackingPick[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [qtyById, setQtyById] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const pick of picks) initial[pick.inventoryRecordId] = pick.quantity;
    return initial;
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const panelWidth = Math.min(
    SOURCE_PANEL_WIDTH,
    typeof window !== "undefined" ? window.innerWidth - 24 : SOURCE_PANEL_WIDTH,
  );
  const menuBox = useFloatingMenu(true, anchorRef, panelRef, {
    width: panelWidth,
    maxHeight: 420,
  });

  const filtered = options.filter((option) => {
    const q = query.trim().toLowerCase();
    return (
      !q ||
      option.distributor.toLowerCase().includes(q) ||
      option.source.toLowerCase().includes(q) ||
      option.expDate.toLowerCase().includes(q) ||
      option.itemId.toLowerCase().includes(q) ||
      option.location.toLowerCase().includes(q) ||
      (option.quantity != null && String(option.quantity).includes(q))
    );
  });

  const taken = options.reduce(
    (sum, option) => sum + (qtyById[option.inventoryRecordId] ?? 0),
    0,
  );
  const stockKnown = options.every((option) => option.quantity != null);
  const stockTotal = options.reduce(
    (sum, option) => sum + (option.quantity ?? 0),
    0,
  );
  const short = stockKnown && stockTotal < orderedQty;
  const overStock = options.some((option) => {
    const stock = option.quantity;
    const take = qtyById[option.inventoryRecordId] ?? 0;
    return stock != null && take > stock;
  });
  const ready = taken === orderedQty && !short && !overStock && orderedQty > 0;

  function applyQty(next: Record<string, number>) {
    const allocation = options
      .map((option) => ({
        inventoryRecordId: option.inventoryRecordId,
        quantity: next[option.inventoryRecordId] ?? 0,
      }))
      .filter((pick) => pick.quantity > 0);
    if (pickTotal(allocation) !== orderedQty) return;
    onApply(allocation);
  }

  function fillFrom(option: SourceOption) {
    const stock = option.quantity ?? 0;
    if (stock <= 0) return;
    const current = qtyById[option.inventoryRecordId] ?? 0;
    let others = 0;
    let otherFridges = 0;
    for (const entry of options) {
      if (entry.inventoryRecordId === option.inventoryRecordId) continue;
      const qty = qtyById[entry.inventoryRecordId] ?? 0;
      if (qty <= 0) continue;
      others += qty;
      otherFridges += 1;
    }
    const replacingSingleFridge =
      current === 0 &&
      stock >= orderedQty &&
      (otherFridges === 0 || (otherFridges === 1 && others === orderedQty));
    if (replacingSingleFridge) {
      onApply([
        { inventoryRecordId: option.inventoryRecordId, quantity: orderedQty },
      ]);
      return;
    }
    const room = Math.max(orderedQty - others, 0);
    const take = Math.min(stock, room);
    if (take <= 0) return;
    const next = { ...qtyById, [option.inventoryRecordId]: take };
    const allocation = options
      .map((entry) => ({
        inventoryRecordId: entry.inventoryRecordId,
        quantity: next[entry.inventoryRecordId] ?? 0,
      }))
      .filter((pick) => pick.quantity > 0);
    if (pickTotal(allocation) === orderedQty) {
      onApply(allocation);
      return;
    }
    setQtyById(next);
  }

  // Parents pass an inline onClose; a ref keeps the listeners from re-subscribing every render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || anchor.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest("[data-location-hover]")
      ) {
        return;
      }
      onCloseRef.current();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Close only this popover, not a dialog underneath it.
        event.stopPropagation();
        onCloseRef.current();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Source"
      data-scroll-lock-allow
      className="ui-select-menu fixed z-[80] overflow-x-hidden overflow-y-auto overscroll-contain rounded-[10px] border border-[#00000014] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
      style={floatingMenuStyle(menuBox)}
    >
      <div className="sticky top-0 z-[1] bg-white px-3 pt-3 pb-2">
        <SearchField
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search"
          fill
        />
        <p className="mt-2 px-1 text-[12px] text-[#8A8A8A]">
          Earliest expiration is first. Take {orderedQty} total.
          {short ? ` Only ${stockTotal} in stock.` : ""}
        </p>
        <div
          className={cn(
            PICK_COLUMNS,
            "mt-2 px-1 text-[11px] font-semibold tracking-[0.04em] text-[#8A8A8A] uppercase",
          )}
        >
          <span>Distributor</span>
          <span>Source</span>
          <span>Exp date</span>
          <span className="text-right">In stock</span>
          <span className="text-right">Take</span>
          <span>Location</span>
        </div>
      </div>
      <div className="px-1 pb-1.5">
        {filtered.map((option) => {
          const take = qtyById[option.inventoryRecordId] ?? 0;
          const stock = option.quantity;
          const tooMany = stock != null && take > stock;
          return (
            <div
              key={option.inventoryRecordId}
              role="option"
              tabIndex={0}
              onClick={() => fillFrom(option)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  fillFrom(option);
                }
              }}
              className={cn(
                PICK_COLUMNS,
                "w-full cursor-pointer rounded-[8px] px-3 py-2.5 text-left text-[13px] text-[#111118] hover:bg-[#FAFAF8]",
                tooMany && "bg-[#FDECEC]",
              )}
            >
              <span className="min-w-0 truncate">{option.distributor}</span>
              <span className="min-w-0 truncate">{option.source}</span>
              <span className="whitespace-nowrap">{option.expDate}</span>
              <span className="text-right tabular-nums">{stock ?? ""}</span>
              <input
                inputMode="numeric"
                aria-label={`Take from ${option.location || option.source}`}
                value={take > 0 ? String(take) : ""}
                placeholder="0"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
                onChange={(event) => {
                  const raw = event.target.value.replace(/[^\d]/g, "");
                  const nextQty = raw === "" ? 0 : Number(raw);
                  setQtyById((current) => ({
                    ...current,
                    [option.inventoryRecordId]: nextQty,
                  }));
                }}
                className={cn(
                  "h-8 w-full rounded-[6px] border bg-white px-2 text-right text-[13px] tabular-nums outline-none",
                  tooMany ? "border-[#E25B5B]" : "border-[#00000014]",
                )}
              />
              <LocationHover
                hoverOnly
                className="text-[13px] text-[#111118]"
                label="Location name"
                placeLabel="Location place"
                locationPlace={option.address || option.location}
              >
                {option.location}
              </LocationHover>
            </div>
          );
        })}
        {!filtered.length ? (
          <div className="px-3 py-4 text-center text-[12px] text-[#8A8A8A]">
            No sources found
          </div>
        ) : null}
      </div>
      <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-[#00000014] bg-white px-4 py-3">
        <span
          className={cn(
            "text-[13px] font-medium tabular-nums",
            ready ? "text-[#2F8F4E]" : "text-[#8A8A8A]",
          )}
        >
          Taken {taken} of {orderedQty}
        </span>
        <button
          type="button"
          disabled={!ready}
          onClick={() => applyQty(qtyById)}
          className="rounded-[8px] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-40"
          style={{ background: ORANGE }}
        >
          Apply
        </button>
      </div>
    </div>,
    document.body,
  );
}

function loadStandardOrders(): Promise<ApiOrder[]> {
  return collectPaginated((page, limit) =>
    ordersApi.list({
      type: "standard",
      // Skip delivered / return / archived so Cooler Packing does not pull the full history.
      active: true,
      page,
      limit,
      fresh: true,
    }),
  );
}

function mapStandardOrder(
  order: ApiOrder,
  index: number,
  catalog: PackingCatalog,
  coolerLabels: ReadonlyMap<string, string>,
): PackOrder {
  const code = orderModelId(order, `ORD-${index + 1}`);
  const customer = orderCustomerName(order);
  const deliveryDateId = deliveryDateIdFromValue(order.deliveryDate);
  const deliveryDate = parseDeliveryDateId(deliveryDateId);
  const coolerIds = orderCoolerTokens(order).map((token) =>
    displayCooler(token, coolerLabels),
  );
  const packingDraft = readPackingDraft(order);
  const draftByProduct = new Map(
    packingDraft.items.map((entry) => [entry.productId, entry.picks]),
  );
  const items: PackingLine[] = (order.items ?? []).map((line, lineIndex) => {
    const name = line.name || line.itemName || "N/A";
    const match = orderLineOptions(
      {
        productId: line.productId,
        name,
        itemCode: line.itemCode,
        itemId: line.itemId,
        distributorName: line.distributorName,
        sourceName: line.sourceName,
        quantity: line.quantity,
        packed: line.packed,
        inventoryRecordId: line.inventoryRecordId,
        availableLocations: line.availableLocations,
        picks: line.picks,
      },
      catalog,
    );
    const category =
      match.category !== "Items"
        ? match.category
        : line.subcategoryName?.trim() ||
          line.categoryName?.trim() ||
          categoryForItem(name);
    const savedPicks = picksFromOrderItem(line);
    const draftPicks =
      !line.packed && line.productId
        ? (draftByProduct.get(line.productId) ?? [])
        : [];
    let picks = savedPicks.length ? savedPicks : draftPicks;
    const taken = line.packedQuantity ?? line.packed_quantity ?? 0;
    if (!picks.length && taken > 0 && match.options[0]?.inventoryRecordId) {
      picks = [
        {
          inventoryRecordId: match.options[0].inventoryRecordId,
          quantity: taken,
        },
      ];
    }
    const primaryId =
      picks[0]?.inventoryRecordId || line.inventoryRecordId?.trim() || "";
    const selected = primaryId
      ? match.options.find((option) => option.inventoryRecordId === primaryId)
      : undefined;
    return {
      id: `${code}-${lineIndex + 1}`,
      catalogItemId: line.productId || `cat-${lineIndex + 1}`,
      name,
      category: category === "Items" ? categoryForItem(name) : category,
      qty: line.quantity ?? 0,
      coolerIds: [],
      packed: Boolean(line.packed),
      selected,
      picks: picks.length ? picks : undefined,
      options: match.options,
    };
  });
  const packerName =
    [order.packer?.firstName, order.packer?.lastName]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    order.packer?.name?.trim() ||
    undefined;
  return {
    id: code,
    recordId: orderRecordId(order),
    customer,
    code,
    itemCount: items.length,
    deliveryDate: deliveryDate ? formatExpectedDelivery(deliveryDate) : "",
    deliveryDateId,
    status: order.status,
    packingStartedAt: displayOperationalTimestamp(order.packingStartedAt),
    packedAt: displayOperationalTimestamp(order.coolerReadyAt),
    loadedAt: displayOperationalTimestamp(order.loadedAt),
    packerId: order.packerId ?? undefined,
    packerName,
    coolerIds: coolerIds.filter((id) => id !== COOLER_PLACEHOLDER),
    packingNotes: readPackingNotes(order),
    packingDraft: packingDraft.items.length ? packingDraft : undefined,
    items,
  };
}

function PackingDetail({
  order,
  coolerOptions,
  locked,
  onClose,
  onSave,
  onReady,
  onPackLine,
  onUnpackLine,
}: {
  order: PackOrder;
  coolerOptions: PackingCoolerOption[];
  locked: boolean;
  onClose: () => void;
  /** Partial save — does not mark cooler ready. */
  onSave: (order: PackOrder) => boolean | Promise<boolean>;
  onReady: (order: PackOrder) => boolean | Promise<boolean>;
  /** Persist picks and deduct inventory when Item Packed is clicked. */
  onPackLine?: (item: PackingLine, order: PackOrder) => Promise<boolean>;
  /** Restore inventory when a packed line’s fridge split is cleared. */
  onUnpackLine?: (item: PackingLine) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(order);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [packingItemId, setPackingItemId] = useState<string | null>(null);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(order.packingNotes ?? "");
  const [notePreviewOpen, setNotePreviewOpen] = useState(false);
  const noteAnchorRef = useRef<HTMLDivElement>(null);
  const [notePreviewBox, setNotePreviewBox] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const [openMenu, setOpenMenu] = useState<{
    id: string;
    anchor: HTMLElement;
  } | null>(null);
  const mdUp = useIsMdUp();

  useEffect(() => {
    setDraft(order);
  }, [
    order,
    order.packingStartedAt,
    order.packedAt,
    order.coolerIds,
    order.packingNotes,
    order.items,
  ]);

  const groups = useMemo(() => {
    const grouped = new Map<string, PackingLine[]>();
    for (const item of draft.items) {
      const title = item.category || "Items";
      const rows = grouped.get(title) ?? [];
      rows.push(item);
      grouped.set(title, rows);
    }
    return [...grouped.entries()];
  }, [draft.items]);

  const allReady = draft.items.every((item) =>
    itemReady(item, draft, coolerOptions),
  );

  function updateItem(id: string, patch: Partial<PackingLine>) {
    setValidationError(null);
    setDraft((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  }

  function applyMainTake(item: PackingLine, raw: string) {
    if (locked) return;
    const allocation = lineAllocation(item);
    if (allocation.length > 1) return;
    const primaryId =
      allocation[0]?.inventoryRecordId ||
      item.selected?.inventoryRecordId?.trim() ||
      "";
    if (!primaryId) return;
    const parsed = raw.replace(/[^\d]/g, "");
    const take = parsed === "" ? 0 : maxTakeForLine(item, Number(parsed));
    const option = item.options.find(
      (entry) => entry.inventoryRecordId === primaryId,
    );
    void clearPackedAllocation(item, {
      picks: take > 0 ? [{ inventoryRecordId: primaryId, quantity: take }] : [],
      selected: option ?? item.selected,
      packed: false,
    });
  }

  function takeInputInvalid(item: PackingLine) {
    const taken = pickTotal(lineAllocation(item));
    const inStock = lineInStockTotal(item);
    if (taken > item.qty) return true;
    if (inStock != null && taken > inStock) return true;
    const allocation = lineAllocation(item);
    if (allocation.length === 1) {
      const option = item.options.find(
        (entry) => entry.inventoryRecordId === allocation[0]?.inventoryRecordId,
      );
      if (
        option?.quantity != null &&
        allocation[0] &&
        allocation[0].quantity > option.quantity
      ) {
        return true;
      }
    }
    return false;
  }

  function requestClose() {
    if (saving) return;
    if (!locked && isDraftDirty(order, draft)) {
      setLeaveConfirmOpen(true);
      return;
    }
    onClose();
  }

  async function handleReady() {
    if (saving) return;
    const incomplete = draft.items.filter(
      (item) => !itemReady(item, draft, coolerOptions),
    );
    if (incomplete.length) {
      const missing = incomplete[0]!;
      const picks = lineAllocation(missing);
      const parts: string[] = [];
      if (!picks.length) parts.push("source");
      else if (pickTotal(picks) !== missing.qty) {
        parts.push(`take quantities that add up to ${missing.qty}`);
      }
      if (!orderCoolerToken(draft)) {
        parts.push("an order cooler");
      }
      if (!missing.packed) parts.push("Item Packed");
      setValidationError(
        `Complete all items before Cooler Ready. "${missing.name}" still needs ${parts.join(", ")}.`,
      );
      document
        .getElementById(`pack-item-${missing.id}`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }

    const coolerIds = chosenCoolers(draft.coolerIds);
    setSaving(true);
    const completed = await onReady({
      ...draft,
      coolerIds,
      packedAt: order.packedAt ?? formatPackTimestamp(),
      loadedAt: order.loadedAt,
      items: draft.items,
    });
    if (!completed) setSaving(false);
  }

  async function markPacked(item: PackingLine) {
    if (locked || packingItemId || saving) return;
    const picks = lineAllocation(item);
    const allocated = pickTotal(picks) === item.qty && picks.length > 0;
    if (!allocated || !orderCoolerToken(draft)) {
      const parts: string[] = [];
      if (!picks.length) parts.push("source and take");
      else if (!allocated) {
        parts.push(`take that adds up to ${item.qty}`);
      }
      if (!orderCoolerToken(draft)) {
        parts.push("an order cooler");
      }
      setValidationError(
        `"${item.name}" still needs ${parts.join(" and ")} before it can be packed.`,
      );
      return;
    }
    if (onPackLine) {
      setPackingItemId(item.id);
      try {
        const ok = await onPackLine({ ...item, picks, packed: true }, draft);
        if (!ok) return;
      } finally {
        setPackingItemId(null);
      }
    }
    updateItem(item.id, { picks, packed: true });
  }

  async function clearPackedAllocation(
    item: PackingLine,
    patch: Partial<PackingLine>,
  ) {
    if (item.packed && onUnpackLine) {
      setPackingItemId(item.id);
      try {
        const ok = await onUnpackLine(item);
        if (!ok) return;
      } finally {
        setPackingItemId(null);
      }
    }
    updateItem(item.id, patch);
  }

  async function handleSave() {
    if (saving || locked) return;
    setSaving(true);
    try {
      const saved = await onSave({
        ...draft,
        coolerIds: chosenCoolers(draft.coolerIds),
      });
      if (saved) {
        setValidationError(null);
      }
    } finally {
      setSaving(false);
    }
  }

  const selectedCooler = orderCoolerToken(draft) || COOLER_PLACEHOLDER;
  const savedNote = draft.packingNotes?.trim() ?? "";

  const cell = "min-w-0 text-[13px] text-[#111118]";

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#333333]/70 p-3 sm:p-6">
      <div className="flex max-h-[calc(100dvh-1.5rem)] min-h-0 w-full max-w-[1120px] flex-col overflow-hidden rounded-[16px] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.22)]">
        <div className="shrink-0 border-b border-[#00000014] bg-white px-4 pt-5 pb-4 md:px-7">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <h1 className="text-[18px] font-semibold tracking-tight text-[#111118] sm:text-[22px]">
                Cooler Packing{" "}
                <span className="font-normal text-[#6B6B6B] italic">
                  for {draft.customer}
                </span>
              </h1>
              <div className="mt-3 w-full max-w-[240px]">
                <Select
                  value={selectedCooler}
                  disabled={locked}
                  onChange={(value) => {
                    setValidationError(null);
                    setDraft((current) => ({
                      ...current,
                      coolerIds: coolerAssigned(value) ? [value] : [],
                    }));
                  }}
                  aria-label="Select Cooler"
                  options={[
                    { value: COOLER_PLACEHOLDER, label: "Select Cooler" },
                    ...coolerOptions.map((option) => ({
                      value: option.label,
                      label: option.label,
                    })),
                  ]}
                />
              </div>
              {locked && order.loadedAt ? (
                <p className="mt-2 text-[13px] text-[#8A8A8A]">
                  Loaded {order.loadedAt}. Packing is locked.
                </p>
              ) : null}
            </div>
            <div className="text-left lg:text-right">
              {draft.packerName ? (
                <p className="text-[13px] font-medium text-[#111118]">
                  {draft.packerName}
                </p>
              ) : null}
              <p className="mt-1 text-[13px] text-[#8A8A8A]">
                Delivery date{" "}
                <span className="font-semibold text-[#111118]">
                  {draft.deliveryDate || "N/A"}
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
          {validationError ? (
            <div className="mb-4 rounded-[10px] border border-[#F5C2C2] bg-[#FDECEC] px-4 py-3 text-[13px] font-medium text-[#E25B5B]">
              {validationError}
            </div>
          ) : null}

          <div className="space-y-5">
            {groups.map(([title, items]) => (
              <section key={title}>
                <ScrollTable minWidth={mdUp ? 880 : 0}>
                  <div className="flex h-10 items-center border-b border-[#00000014] bg-[#FBF9F9] px-4">
                    <span className="text-[14px] font-semibold text-[#111118]">
                      {title}
                    </span>
                  </div>
                  {mdUp ? (
                    <div
                      className={cn(
                        PACK_COLUMNS,
                        TABLE_HEADER,
                        PINNED_HEADER,
                        "h-10 border-b border-[#00000014]",
                      )}
                    >
                      <div>Item Name</div>
                      <div>
                        Source
                        <span className="text-danger"> *</span>
                      </div>
                      <div className="text-right">In Stock</div>
                      <div className="text-right">QTY</div>
                      <div className="text-right">Take</div>
                      <div className="text-right">Item Packed</div>
                    </div>
                  ) : null}
                  <div>
                    {items.map((item) => {
                      const sourceOpen = openMenu?.id === item.id;
                      const summary = packingLineSummary(item);
                      const inStock = lineInStockTotal(item);
                      const picks = lineAllocation(item);
                      const taken = pickTotal(picks);
                      const takeSplit = picks.length > 1;
                      const takeDisabled =
                        locked ||
                        takeSplit ||
                        (!picks.length && !item.selected);

                      const sourceField = (
                        <>
                          <button
                            type="button"
                            disabled={locked}
                            onClick={(event) => {
                              const anchor = event.currentTarget;
                              setOpenMenu((current) =>
                                current?.id === item.id
                                  ? null
                                  : { id: item.id, anchor },
                              );
                            }}
                            className="inline-flex max-w-full items-center gap-1 text-left text-[13px] disabled:cursor-default"
                            title={summary.source || undefined}
                          >
                            <ChevronDown
                              size={14}
                              className="shrink-0 text-[#8A8A8A]"
                            />
                            <span
                              className={cn(
                                "truncate",
                                summary.source
                                  ? "text-[#111118]"
                                  : "text-[#8A8A8A]",
                              )}
                            >
                              {summary.source || "Select"}
                            </span>
                          </button>
                          {sourceOpen ? (
                            <SourcePicker
                              anchor={openMenu.anchor}
                              options={item.options}
                              orderedQty={item.qty}
                              picks={lineAllocation(item)}
                              onClose={() => setOpenMenu(null)}
                              onApply={(picks) => {
                                const primary = item.options.find(
                                  (option) =>
                                    option.inventoryRecordId ===
                                    picks[0]?.inventoryRecordId,
                                );
                                void clearPackedAllocation(item, {
                                  picks,
                                  selected: primary,
                                  packed: false,
                                }).then(() => setOpenMenu(null));
                              }}
                            />
                          ) : null}
                        </>
                      );

                      const takeInput = (
                        <input
                          inputMode="numeric"
                          aria-label={`Take quantity for ${item.name}`}
                          disabled={takeDisabled}
                          value={taken > 0 ? String(taken) : "0"}
                          placeholder="0"
                          title={
                            takeSplit
                              ? "Multiple sources — adjust Take in the source menu"
                              : undefined
                          }
                          onChange={(event) =>
                            applyMainTake(item, event.target.value)
                          }
                          className={cn(
                            "h-9 w-full rounded-[6px] border bg-white px-2 text-right text-[13px] tabular-nums outline-none disabled:cursor-default disabled:bg-[#F5F5F3] disabled:text-[#8A8A8A]",
                            mdUp ? "max-w-[72px]" : "max-w-none",
                            takeInputInvalid(item)
                              ? "border-[#E25B5B]"
                              : "border-[#00000014]",
                          )}
                        />
                      );

                      const packedAction = item.packed ? (
                        <span className="inline-flex items-center justify-end gap-2">
                          <span className="text-[13px] font-medium text-[#2F8F4E]">
                            Packed
                          </span>
                          <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#2F8F4E] text-white">
                            <Check size={11} strokeWidth={3} />
                          </span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={packingItemId === item.id || saving}
                          onClick={() => void markPacked(item)}
                          className="text-[13px] font-medium disabled:opacity-50"
                          style={{ color: LINK_BLUE }}
                        >
                          {packingItemId === item.id
                            ? "Packing…"
                            : "Item Packed"}
                        </button>
                      );

                      if (!mdUp) {
                        return (
                          <div
                            key={item.id}
                            id={`pack-item-${item.id}`}
                            className={cn(
                              "space-y-3 border-b border-[#00000014] px-4 py-4 last:border-b-0",
                              sourceOpen && "bg-[#FAFAF8]",
                            )}
                          >
                            <div className="text-[14px] font-medium text-[#111118]">
                              {item.name}
                            </div>
                            <div className="min-w-0">
                              <div className="mb-1 text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                                Source<span className="text-danger"> *</span>
                              </div>
                              {sourceField}
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                                  In stock
                                </div>
                                <div className="mt-1 text-[13px] font-medium text-[#111118] tabular-nums">
                                  {inStock ?? "—"}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                                  Qty
                                </div>
                                <div className="mt-1 text-[13px] font-semibold text-[#111118] tabular-nums">
                                  {item.qty}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                                  Take
                                </div>
                                <div className="mt-1">{takeInput}</div>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-3 border-t border-[#0000000A] pt-3">
                              <span className="text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                                Packed
                              </span>
                              {packedAction}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={item.id}
                          id={`pack-item-${item.id}`}
                          className={cn(
                            PACK_COLUMNS,
                            "border-b border-[#00000014] py-3.5 last:border-b-0",
                            sourceOpen && "bg-[#FAFAF8]",
                          )}
                        >
                          <div className={cn(cell, "truncate font-medium")}>
                            {item.name}
                          </div>
                          <div className={cell}>{sourceField}</div>
                          <div
                            className={cn(
                              cell,
                              "text-right font-medium tabular-nums",
                            )}
                          >
                            {inStock ?? "—"}
                          </div>
                          <div
                            className={cn(
                              cell,
                              "text-right font-semibold tabular-nums",
                            )}
                          >
                            {item.qty}
                          </div>
                          <div className={cell}>{takeInput}</div>
                          <div className="text-right">{packedAction}</div>
                        </div>
                      );
                    })}
                  </div>
                </ScrollTable>
              </section>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#00000014] bg-white px-4 py-4 md:gap-5 md:px-7">
          <div ref={noteAnchorRef} className="relative">
            {savedNote ? (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    setNoteDraft(draft.packingNotes ?? "");
                    setNoteModalOpen(true);
                    setNotePreviewOpen(false);
                  }}
                  className="text-[14px] font-medium disabled:opacity-40"
                  style={{ color: LINK_BLUE }}
                >
                  Edit Note
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const box = noteAnchorRef.current?.getBoundingClientRect();
                    if (box) {
                      setNotePreviewBox({
                        left: box.left,
                        bottom: window.innerHeight - box.top + 10,
                      });
                    }
                    setNotePreviewOpen((open) => !open);
                  }}
                  className="text-[14px] font-medium text-[#111118]"
                >
                  View
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setNoteDraft("");
                  setNoteModalOpen(true);
                }}
                className="text-[14px] font-medium disabled:opacity-40"
                style={{ color: LINK_BLUE }}
              >
                + Add Note
              </button>
            )}
            {notePreviewOpen && savedNote && notePreviewBox
              ? createPortal(
                  <div
                    className="fixed z-[60] w-[min(420px,calc(100vw-3rem))] rounded-[12px] border border-[#00000014] bg-white px-4 py-3 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                    style={{
                      left: notePreviewBox.left,
                      bottom: notePreviewBox.bottom,
                    }}
                  >
                    <div className="text-[11px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
                      Note
                    </div>
                    <p className="mt-1.5 text-[13px] leading-snug whitespace-pre-wrap text-[#111118]">
                      {savedNote}
                    </p>
                  </div>,
                  document.body,
                )
              : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 md:gap-5">
            <button
              type="button"
              onClick={requestClose}
              disabled={saving}
              className={cn(
                "text-[14px] font-medium text-[#111118]",
                saving && "pointer-events-none opacity-40",
              )}
            >
              Cancel & Close
            </button>
            {locked ? null : (
              <>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className={cn(
                    "inline-flex items-center justify-center rounded-[8px] border border-[#00000014] bg-white px-5 py-2.5 text-[14px] font-semibold text-[#111118]",
                    saving && "pointer-events-none opacity-40",
                  )}
                >
                  Save & Close
                </button>
                <button
                  type="button"
                  onClick={() => void handleReady()}
                  disabled={saving}
                  aria-busy={saving}
                  className={cn(
                    "inline-flex items-center justify-center gap-2 rounded-[8px] px-6 py-2.5 text-[14px] font-semibold text-white",
                    !allReady && !saving && "opacity-40",
                    saving && "pointer-events-none",
                  )}
                  style={{ background: ORANGE }}
                >
                  {saving ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Cooler Ready"
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        <ConfirmDialog
          open={leaveConfirmOpen}
          title="Leave packing?"
          message="You have unsaved packing changes. Leave without completing Cooler Ready?"
          confirmLabel="Leave"
          onClose={() => setLeaveConfirmOpen(false)}
          onConfirm={onClose}
        />

        {noteModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#333333]/50 p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="add-note-title"
              className="w-full max-w-[520px] rounded-[16px] bg-white px-6 py-5 shadow-[0_20px_60px_rgba(0,0,0,0.22)]"
            >
              <h2
                id="add-note-title"
                className="text-[20px] font-semibold text-[#111118]"
              >
                {savedNote ? "Edit Note" : "Add Note"}
              </h2>
              <Textarea
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                placeholder="Optional packing notes…"
                className="mt-4 min-h-[140px] resize-y text-[13px]"
              />
              <div className="mt-5 flex items-center justify-end gap-4">
                <button
                  type="button"
                  onClick={() => setNoteModalOpen(false)}
                  className="text-[14px] font-medium text-[#111118]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setValidationError(null);
                    setDraft((current) => ({
                      ...current,
                      packingNotes: noteDraft,
                    }));
                    setNoteModalOpen(false);
                    setNotePreviewOpen(false);
                  }}
                  className="inline-flex items-center justify-center rounded-[8px] bg-[#111118] px-4 py-2 text-[14px] font-semibold text-white"
                >
                  {savedNote ? "Save Note" : "Add Note"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

const ROW_GRID =
  "grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,1fr)] items-center gap-x-4 px-4";

const PACK_COLUMNS =
  "grid grid-cols-[minmax(0,1.35fr)_minmax(0,1.05fr)_72px_56px_80px_128px] items-center gap-x-4 px-4";

export default function PackingCoolersPage() {
  useDocumentTitle("Cooler Packing");
  const canAct = grantsApiPermissions(getSessionPermissionNames(), [
    "update:order_status",
  ]);

  const { upsertPacking, markLoaded, markPackingStarted, packingByCode } =
    usePackingHandoff();
  const { notifyApiError, showError, showSuccess } = useApiFeedback();
  const mdUp = useIsMdUp();

  const apiLive = isApiConfigured();
  const catalogRef = useRef<PackingCatalog>(OFFLINE_CATALOG);
  const coolerLabelsRef = useRef<Map<string, string>>(new Map());

  const [orders, setOrders] = useState(() =>
    apiLive ? [] : createPackingOrders(),
  );
  const [loading, setLoading] = useState(apiLive);
  const [loadFailed, setLoadFailed] = useState(false);
  const [coolerOptions, setCoolerOptions] = useState<PackingCoolerOption[]>(
    () => (apiLive ? [] : PACKING_COOLERS),
  );
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("");
  const [activeDateId, setActiveDateId] = useState(() =>
    toDeliveryDateId(upcomingCustomerDeliveryDate()),
  );
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [loadingOrderIds, setLoadingOrderIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const loadingOrderIdsRef = useRef(new Set<string>());

  const hydrated = useMemo(
    () => orders.map((order) => applyHandoff(order, packingByCode[order.code])),
    [orders, packingByCode],
  );

  const deliveryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const order of hydrated) {
      const assigned = Boolean(order.packerId);
      if (!assigned || !order.deliveryDateId) continue;
      counts.set(
        order.deliveryDateId,
        (counts.get(order.deliveryDateId) ?? 0) + 1,
      );
    }
    return counts;
  }, [hydrated]);
  const { chipRowRef, chips: deliveryChips } = useWeekChipWindow(
    activeDateId,
    deliveryCounts,
    CUSTOMER_DELIVERY_WEEKDAYS,
  );

  const activeOrder =
    hydrated.find((order) => order.id === activeOrderId) ?? null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let next = hydrated.filter((order) => {
      const assigned = Boolean(order.packerId);
      const matchesDate =
        !activeDateId ||
        !order.deliveryDateId ||
        order.deliveryDateId === activeDateId;
      const matchesSearch =
        !q ||
        order.customer.toLowerCase().includes(q) ||
        order.code.toLowerCase().includes(q) ||
        order.coolerIds.some((coolerId) => coolerId.toLowerCase().includes(q));
      return assigned && matchesDate && matchesSearch;
    });

    if (sortBy === "packed-first") {
      next = [...next].sort(
        (a, b) => Number(Boolean(b.packedAt)) - Number(Boolean(a.packedAt)),
      );
    } else if (sortBy === "name") {
      next = [...next].sort((a, b) => a.customer.localeCompare(b.customer));
    }

    return next;
  }, [hydrated, search, sortBy, activeDateId]);

  const listWindow = usePagedList(
    filtered,
    `${search}|${sortBy}|${activeDateId}`,
  );

  useEffect(() => {
    if (!apiLive) return;
    let cancelled = false;
    void Promise.all([
      loadStandardOrders(),
      coolersApi.list(),
      inventoryApi.list({ fresh: true }).catch(() => []),
      productsApi.list({ fresh: true }).catch(() => []),
      itemsApi.list({ fresh: true }).catch(() => []),
      distributorsApi.list({ fresh: true }).catch(() => []),
      sourcesApi.list({ fresh: true }).catch(() => []),
    ])
      .then(
        ([
          orderItems,
          coolers,
          inventoryRows,
          products,
          items,
          distributors,
          sources,
        ]) => {
          if (cancelled) return;
          const labels = new Map<string, string>();
          const seen = new Set<string>();
          const options = coolers
            .flatMap((cooler) => {
              const id = cooler.id?.trim() ?? "";
              const label = cooler.coolerCode?.trim() || "";
              // Packing only needs coded warehouse coolers, not bare UUID rows.
              if (!id || !label || seen.has(id)) return [];
              seen.add(id);
              labels.set(id, label);
              labels.set(label, label);
              return [{ id, label }];
            })
            .sort((a, b) => a.label.localeCompare(b.label));
          coolerLabelsRef.current = labels;
          if (options.length) setCoolerOptions(options);
          catalogRef.current = buildPackingCatalog(
            inventoryRows,
            productItemIdMap(products),
            packingParties({ items, distributors, sources }),
          );
          const mapped = orderItems.map((order, index) =>
            mapStandardOrder(order, index, catalogRef.current, labels),
          );
          setOrders(mapped);
        },
      )
      .catch((error) => {
        if (!cancelled) {
          setLoadFailed(true);
          notifyApiError(error, "Failed to load packing orders.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiLive, notifyApiError]);

  async function markOrderLoaded(order: PackOrder) {
    if (loadingOrderIdsRef.current.has(order.id)) return;
    loadingOrderIdsRef.current.add(order.id);
    setLoadingOrderIds(new Set(loadingOrderIdsRef.current));
    try {
      let loadedAt = formatPackTimestamp();
      if (apiLive && order.recordId) {
        const remote = await ordersApi.loaded(order.recordId);
        loadedAt = displayOperationalTimestamp(remote.loadedAt) ?? loadedAt;
      }
      setOrders((current) =>
        current.map((entry) =>
          entry.id === order.id ? { ...entry, loadedAt } : entry,
        ),
      );
      markLoaded(order.code, loadedAt);
      upsertPacking({
        orderCode: order.code,
        packedAt: order.packedAt,
        coolerReadyAt: order.packedAt,
        loadedAt,
        coolerIds: order.coolerIds,
        packerName:
          packingByCode[order.code]?.packerName || order.packerName || "",
        packerId: packingByCode[order.code]?.packerId || order.packerId,
        packingStartedAt: packingByCode[order.code]?.packingStartedAt,
        items: order.items,
      });
    } catch (error) {
      notifyApiError(error, "Failed to mark the order loaded.");
    } finally {
      loadingOrderIdsRef.current.delete(order.id);
      setLoadingOrderIds(new Set(loadingOrderIdsRef.current));
    }
  }

  function openPacking(order: PackOrder) {
    setActiveOrderId(order.id);
  }

  async function commitPacking(
    baseline: PackOrder,
    updated: PackOrder,
    finish: boolean,
  ): Promise<boolean> {
    let saved: PackOrder = {
      ...updated,
      coolerIds: chosenCoolers(updated.coolerIds),
    };

    if (apiLive && saved.recordId) {
      const orderId = saved.recordId;
      try {
        let remote: ApiOrder | null = null;
        const coolerToken = orderCoolerToken(saved);
        const coolerId = coolerUuid(coolerToken, coolerOptions);
        const coolerCode = coolerToken
          ? coolerCodeForSave(coolerToken, coolerOptions)
          : null;
        const packingItems = saved.items.flatMap((item) => {
          const productId = item.catalogItemId.trim();
          if (!isUuid(productId)) return [];
          const picks = lineAllocation(item);
          const take = pickTotal(picks);
          return [
            {
              productId,
              take,
              packedQuantity: take,
              packed: item.packed,
              ...(picks.length ? { picks } : {}),
            },
          ];
        });
        const draftItems = packingItems
          .filter((item) => !item.packed && (item.picks?.length ?? 0) > 0)
          .map((item) => ({
            productId: item.productId,
            picks: item.picks ?? [],
          }));
        saved = {
          ...saved,
          packingDraft: draftItems.length ? { items: draftItems } : undefined,
        };

        try {
          remote = await ordersApi.savePackingProgress(orderId, {
            packingNotes: saved.packingNotes?.trim() || null,
            ...(coolerCode ? { coolerCode } : {}),
            ...(coolerId ? { coolerId } : {}),
            items: packingItems,
          });
          saved = {
            ...saved,
            status: remote?.status ?? "packing",
            packingStartedAt:
              displayOperationalTimestamp(remote?.packingStartedAt) ??
              saved.packingStartedAt ??
              formatPackTimestamp(),
            packingNotes: saved.packingNotes ?? readPackingNotes(remote),
          };
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            (error.status !== 404 && error.status !== 405)
          ) {
            throw error;
          }
          if (!baseline.packingStartedAt && !saved.packingStartedAt) {
            remote = await ordersApi.startPacking(orderId);
            saved = {
              ...saved,
              packingStartedAt:
                displayOperationalTimestamp(remote?.packingStartedAt) ??
                formatPackTimestamp(),
            };
          }

          if (coolerCode || coolerId) {
            remote = await ordersApi.assignOrderCooler(orderId, {
              ...(coolerCode ? { coolerCode } : {}),
              ...(coolerId ? { coolerId } : {}),
              packingNotes: saved.packingNotes?.trim() || null,
            });
          }
        }

        const writes = lineWrites(
          baseline.items,
          saved.items,
          saved,
          coolerOptions,
        );
        if (typeof writes === "string") {
          showError(writes);
          return false;
        }
        for (const write of writes) {
          const single = write.picks.length === 1 ? write.picks[0] : undefined;
          remote = await ordersApi.packItem(orderId, write.productId, {
            coolerId: write.coolerId,
            packed: true,
            take: pickTotal(write.picks),
            packedQuantity: pickTotal(write.picks),
            picks: write.picks,
            ...(single ? { inventoryRecordId: single.inventoryRecordId } : {}),
          });
          // Record each saved line right away: if a later line fails, a retry
          // must not send (and deduct stock for) this one again.
          const savedRemote = remote;
          setOrders((current) =>
            current.map((row) =>
              row.id === baseline.id ? applyRemoteOrder(row, savedRemote) : row,
            ),
          );
        }

        if (finish) {
          if (!baseline.packedAt) {
            remote = await ordersApi.coolerReady(orderId);
          }
          const fromServer = remote ? applyRemoteOrder(baseline, remote) : null;
          saved = {
            ...saved,
            packedAt:
              fromServer?.packedAt ?? saved.packedAt ?? formatPackTimestamp(),
            loadedAt: fromServer?.loadedAt ?? saved.loadedAt,
            coolerIds: fromServer?.coolerIds.length
              ? fromServer.coolerIds
              : saved.coolerIds,
            items: fromServer?.items.length ? fromServer.items : saved.items,
            packingStartedAt:
              fromServer?.packingStartedAt ?? saved.packingStartedAt,
            packingNotes: saved.packingNotes ?? fromServer?.packingNotes,
            packingDraft: saved.packingDraft ?? fromServer?.packingDraft,
          };
        } else if (remote) {
          const fromServer = applyRemoteOrder(baseline, remote);
          saved = {
            ...saved,
            items: fromServer.items.length ? fromServer.items : saved.items,
            coolerIds: fromServer.coolerIds.length
              ? fromServer.coolerIds
              : saved.coolerIds,
            packingStartedAt:
              fromServer.packingStartedAt ?? saved.packingStartedAt,
            packingNotes: saved.packingNotes ?? fromServer?.packingNotes,
            packingDraft: fromServer.packingDraft ?? saved.packingDraft,
          };
        }
      } catch (error) {
        notifyApiError(
          error,
          finish ? "Failed to save packing." : "Failed to save progress.",
        );
        return false;
      }
    } else if (!saved.packingStartedAt) {
      const started = formatPackTimestamp();
      saved = { ...saved, packingStartedAt: started };
      markPackingStarted(saved.code, started);
    }

    setOrders((current) =>
      current.map((order) => (order.id === saved.id ? saved : order)),
    );

    upsertPacking({
      orderCode: saved.code,
      coolerIds: saved.coolerIds,
      packingNotes: saved.packingNotes ?? "",
      packingStartedAt:
        saved.packingStartedAt ?? packingByCode[saved.code]?.packingStartedAt,
      items: saved.items,
      packerName:
        packingByCode[saved.code]?.packerName || saved.packerName || "",
      packerId: packingByCode[saved.code]?.packerId || saved.packerId,
      ...(finish
        ? {
            packedAt: saved.packedAt,
            coolerReadyAt: saved.packedAt,
            loadedAt: saved.loadedAt,
          }
        : {}),
    });

    setActiveOrderId(null);
    if (!finish) {
      showSuccess("Packing progress saved.");
    }
    return true;
  }

  /** Replace a row with the server's copy, keeping the list's public code. */
  function applyRemoteOrder(row: PackOrder, remote: ApiOrder): PackOrder {
    const mapped = mapStandardOrder(
      remote,
      0,
      catalogRef.current,
      coolerLabelsRef.current,
    );
    return {
      ...row,
      ...mapped,
      id: row.id,
      code: row.code,
      recordId: row.recordId ?? mapped.recordId,
      customer: mapped.customer !== "N/A" ? mapped.customer : row.customer,
      items: mapped.items.length ? mapped.items : row.items,
      status: mapped.status ?? row.status,
      packingStartedAt: mapped.packingStartedAt ?? row.packingStartedAt,
      packedAt: mapped.packedAt ?? row.packedAt,
      loadedAt: mapped.loadedAt ?? row.loadedAt,
      packingNotes: row.packingNotes || mapped.packingNotes,
      packingDraft: mapped.packingDraft ?? row.packingDraft,
    };
  }

  function cycleChip(delta: number) {
    setActiveDateId((current) => shiftCustomerDeliveryDateId(current, delta));
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Cooler Packing"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search"
            />
            <Select
              value={sortBy}
              onChange={setSortBy}
              aria-label="Sort by"
              className="w-full sm:w-[140px]"
              options={[
                { value: "", label: "Sort by" },
                { value: "name", label: "Customer" },
                { value: "packed-first", label: "Packed first" },
              ]}
            />
            <div className="ml-auto text-[12px] text-[#8A8A8A]">
              {formatTodayLabel()}
            </div>
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        <div className={DATE_CHIP_ROW}>
          <div ref={chipRowRef} className={DATE_CHIP_SCROLL}>
            {deliveryChips.map((chip) => (
              <DeliveryDateChip
                key={chip.id}
                label={chip.label}
                count={chip.count}
                active={activeDateId === chip.id}
                onClick={() => setActiveDateId(chip.id)}
              />
            ))}
          </div>

          <div className={cn("relative z-30 shrink-0", DATE_NAV_GROUP)}>
            <DateNavButton
              aria-label="Previous dates"
              disabled={activeDateId <= earliestCarouselChipId(activeDateId)}
              onClick={() => cycleChip(-1)}
            >
              <ChevronLeft size={14} />
            </DateNavButton>
            <DateNavButton aria-label="Next dates" onClick={() => cycleChip(1)}>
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
                minDateId={earliestCarouselChipId(activeDateId)}
                dateCounts={deliveryCounts}
                selectedDateId={activeDateId}
                initialMonth={parseDeliveryDateId(activeDateId) ?? new Date()}
                onSelectDate={(dateId) => {
                  setActiveDateId(dateId);
                  setCalendarOpen(false);
                }}
                onClose={() => setCalendarOpen(false)}
              />
            ) : null}
          </div>
        </div>

        {loading ? (
          <AppLoader variant="table" label="Loading orders" className="mt-4" />
        ) : (
          <>
            {filtered.length ? (
              <ScrollTable fill minWidth={mdUp ? 960 : 0} className="mt-4">
                {mdUp ? (
                  <div
                    className={cn(
                      ROW_GRID,
                      MUTED_HEADER,
                      PINNED_HEADER,
                      "h-10 border-b border-[#00000014]",
                    )}
                  >
                    <div>Customer Order ID</div>
                    <div>Action</div>
                    <div>Cooler ID</div>
                    <div>Loading</div>
                  </div>
                ) : null}

                {listWindow.visible.map((order) => {
                  const packed = Boolean(order.packedAt);
                  const loaded = Boolean(order.loadedAt);

                  const customerBlock = (
                    <button
                      type="button"
                      onClick={() => {
                        if (canAct) openPacking(order);
                      }}
                      className="min-w-0 text-left"
                    >
                      <div className="flex items-center gap-1 text-[14px] font-semibold text-[#111118]">
                        {order.customer}
                        {canAct ? (
                          <ChevronRight size={14} className="text-[#A9A9A9]" />
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <IdPill>{order.code}</IdPill>
                        <span className="text-[12px] text-[#8A8A8A]">
                          {order.itemCount}{" "}
                          {order.itemCount === 1 ? "item" : "items"}
                        </span>
                      </div>
                    </button>
                  );

                  const packingActive =
                    !packed &&
                    (order.status === "packing" ||
                      Boolean(order.packingStartedAt) ||
                      Boolean(packingByCode[order.code]?.packingStartedAt) ||
                      order.items.some((line) => line.packed) ||
                      order.items.some(
                        (line) => pickTotal(lineAllocation(line)) > 0,
                      ));

                  const actionBlock = packed ? (
                    <div className="inline-flex flex-wrap items-center gap-3">
                      <span
                        className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[12px] font-semibold text-white"
                        style={{ background: PACKED_GREEN }}
                      >
                        Packed
                        <Check size={12} strokeWidth={3} />
                      </span>
                      <span className="text-[12px] text-[#111118]">
                        {order.packedAt}
                      </span>
                    </div>
                  ) : canAct ? (
                    packingActive ? (
                      <button
                        type="button"
                        onClick={() => openPacking(order)}
                        className="inline-flex h-9 items-center rounded-[10px] px-3.5 text-[12px] font-semibold text-white"
                        style={{ background: ORANGE }}
                      >
                        Packing
                      </button>
                    ) : (
                      <Button variant="dark" onClick={() => openPacking(order)}>
                        Start Packing
                      </Button>
                    )
                  ) : (
                    <span className="text-[13px] text-[#8A8A8A]">
                      Not packed
                    </span>
                  );

                  const coolerBlock =
                    order.coolerIds.length && (packed || packingActive) ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex flex-col gap-1.5">
                          {order.coolerIds.map((coolerId) => (
                            <IdPill key={coolerId}>{coolerId}</IdPill>
                          ))}
                        </div>
                        {!loaded && canAct && packed ? (
                          <button
                            type="button"
                            onClick={() => openPacking(order)}
                            className="inline-flex h-9 items-center text-[13px] font-medium"
                            style={{ color: LINK_BLUE }}
                          >
                            Edit
                          </button>
                        ) : null}
                      </div>
                    ) : null;

                  const loadingBlock = packed ? (
                    loaded ? (
                      <div className="inline-flex flex-wrap items-center gap-3">
                        <span
                          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[12px] font-semibold text-white"
                          style={{ background: PACKED_GREEN }}
                        >
                          Loaded
                          <Check size={12} strokeWidth={3} />
                        </span>
                        <span className="text-[12px] text-[#111118]">
                          {order.loadedAt}
                        </span>
                      </div>
                    ) : canAct ? (
                      <Button
                        variant="dark"
                        disabled={loadingOrderIds.has(order.id)}
                        aria-busy={loadingOrderIds.has(order.id)}
                        onClick={() => void markOrderLoaded(order)}
                        className="rounded-[10px] text-[12px]"
                      >
                        {loadingOrderIds.has(order.id) ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            Loading...
                          </>
                        ) : (
                          "Load Now"
                        )}
                      </Button>
                    ) : null
                  ) : null;

                  if (!mdUp) {
                    return (
                      <div
                        key={order.id}
                        className="space-y-3 border-b border-[#00000014] px-4 py-4 last:border-b-0"
                      >
                        {customerBlock}
                        <div>
                          <div className={cn(MUTED_HEADER, "mb-1.5")}>
                            Action
                          </div>
                          {actionBlock}
                        </div>
                        {coolerBlock ? (
                          <div>
                            <div className={cn(MUTED_HEADER, "mb-1.5")}>
                              Cooler ID
                            </div>
                            {coolerBlock}
                          </div>
                        ) : null}
                        {loadingBlock ? (
                          <div>
                            <div className={cn(MUTED_HEADER, "mb-1.5")}>
                              Loading
                            </div>
                            {loadingBlock}
                          </div>
                        ) : null}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={order.id}
                      className={cn(
                        ROW_GRID,
                        "min-h-[88px] border-b border-[#00000014] py-4 last:border-b-0",
                      )}
                    >
                      {customerBlock}
                      <div>{actionBlock}</div>
                      <div>{coolerBlock}</div>
                      <div>{loadingBlock}</div>
                    </div>
                  );
                })}
              </ScrollTable>
            ) : (
              <div className="mt-4 rounded-[10px] border border-[#00000014] bg-white px-6 py-12 text-center text-[14px] text-[#8A8A8A]">
                {loadFailed
                  ? "Couldn't load packing orders."
                  : apiLive && !hydrated.some((order) => order.packerId)
                    ? "No orders have a packer yet."
                    : "No orders match your filters."}
              </div>
            )}
            {filtered.length ? (
              <PaginationBar
                page={listWindow.page}
                total={listWindow.total}
                pageSize={listWindow.pageSize}
                onPageChange={listWindow.setPage}
                onPageSizeChange={listWindow.setPageSize}
              />
            ) : null}
          </>
        )}
      </div>
      {activeOrder ? (
        <PackingDetail
          key={activeOrder.id}
          order={activeOrder}
          coolerOptions={coolerOptions}
          locked={Boolean(activeOrder.loadedAt)}
          onClose={() => setActiveOrderId(null)}
          onSave={(updated) => commitPacking(activeOrder, updated, false)}
          onPackLine={async (item, orderSnapshot) => {
            if (!apiLive || !activeOrder.recordId) return true;
            const productId = item.catalogItemId.trim();
            const picks = lineAllocation(item);
            const coolerId = coolerUuid(
              orderCoolerToken(orderSnapshot),
              coolerOptions,
            );
            if (!isUuid(productId) || !coolerId || !picks.length) {
              showError(`"${item.name}" is missing cooler or inventory picks.`);
              return false;
            }
            try {
              const single = picks.length === 1 ? picks[0] : undefined;
              const remote = await ordersApi.packItem(
                activeOrder.recordId,
                productId,
                {
                  coolerId,
                  packed: true,
                  take: pickTotal(picks),
                  packedQuantity: pickTotal(picks),
                  picks,
                  ...(single
                    ? { inventoryRecordId: single.inventoryRecordId }
                    : {}),
                },
              );
              if (remote?.id || remote?.orderCode || remote?.status) {
                setOrders((current) =>
                  current.map((row) =>
                    row.id === activeOrder.id
                      ? applyRemoteOrder(row, remote)
                      : row,
                  ),
                );
              }
              return true;
            } catch (error) {
              notifyApiError(
                error,
                "Failed to pack item and update inventory.",
              );
              return false;
            }
          }}
          onUnpackLine={async (item) => {
            if (!apiLive || !activeOrder.recordId) return true;
            const productId = item.catalogItemId.trim();
            if (!isUuid(productId)) return true;
            try {
              const remote = await ordersApi.unpackItem(
                activeOrder.recordId,
                productId,
              );
              if (remote?.id || remote?.orderCode || remote?.status) {
                setOrders((current) =>
                  current.map((row) =>
                    row.id === activeOrder.id
                      ? applyRemoteOrder(row, remote)
                      : row,
                  ),
                );
              }
              return true;
            } catch (error) {
              notifyApiError(
                error,
                "Failed to unpack item and restore inventory.",
              );
              return false;
            }
          }}
          onReady={(updated) => commitPacking(activeOrder, updated, true)}
        />
      ) : null}
    </div>
  );
}
