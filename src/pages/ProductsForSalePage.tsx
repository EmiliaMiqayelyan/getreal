import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";

import { AddProductForSaleModal } from "@/components/products/AddProductForSaleModal";
import { LimitOrderQuantityCheckbox } from "@/components/products/LimitOrderQuantityCheckbox";
import { Header } from "@/components/layout/AdminHeader";
import { IdPill } from "@/components/ui/Badge";
import { AppLoader } from "@/components/ui/AppLoader";
import { Button } from "@/components/ui/Button";
import { EmptyStateBox } from "@/components/ui/EmptyStateBox";
import { IconButton } from "@/components/ui/IconButton";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { Switch } from "@/components/ui/Switch";
import { DraggableCategoryTabs } from "@/components/products/DraggableCategoryTabs";
import { ThumbImage } from "@/components/ui/ThumbImage";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import {
  nextProductId,
  nextProductSortOrder,
  productFromItem,
} from "@/constants/productsForSale";
import { useAppCatalog, useCatalogSlice } from "@/context/AppCatalogContext";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePagedList } from "@/hooks/usePagedList";
import { useIsMdUp } from "@/hooks/useMediaQuery";
import {
  categoriesApi,
  isApiConfigured,
  mapApiProductToProductForSale,
  productsApi,
  subcategoriesApi,
} from "@/lib/api";
import { toCreateProductPayload } from "@/lib/api/payloads";
import { type Item, type ItemPhoto } from "@/types/item";
import type { Source } from "@/types/source";
import { type ProductForSale } from "@/types/productForSale";
import {
  applyCategoryNameOrder,
  categoryNamesFromCatalog,
  categoryReorderPayload,
  saveOfflineCategoryOrder,
} from "@/utils/categories";
import { cn } from "@/utils/cn";
import { findByEntityRef, recordRef } from "@/utils/entityIds";
import {
  confirmLimitOrderQuantitySaved,
  persistLimitOrderQuantityToInventory,
} from "@/utils/inventoryOrderLimit";
import { getItemPrimaryPhoto } from "@/utils/items";
import { validateAddProductForSale } from "@/utils/productForSaleForm";
import {
  filterProductsForSale,
  formatProductSalePrice,
  formatSubcategoryTitle,
  getProductsForSaleEmptyMessage,
  groupProductsForSale,
  reorderProductsInSubcategory,
  resolveProductDetails,
  resolveProductTableDisplay,
  uniqueProductFieldValues,
} from "@/utils/productsForSalePage";
import {
  applyVisibleSubcategoryOrder,
  subcategoryReorderPayload,
  subcategoriesForCategory,
} from "@/utils/subcategories";

const EDIT_LINK =
  "cursor-pointer text-[13px] font-semibold text-[#2165D4] hover:underline";
const BODY = "text-[13px] font-medium leading-none text-[#111118]";

/** One track list for the header and every body row. Not a subgrid item — sticky grid items overlap the first row. */
const PRODUCT_COLUMNS =
  "grid grid-cols-[40px_112px_64px_72px_64px_minmax(176px,1fr)_minmax(120px,180px)_96px_minmax(120px,140px)_132px] items-center gap-x-4 px-4";
const PRODUCT_MOBILE_COLUMNS =
  "grid grid-cols-[32px_minmax(0,1fr)_52px_44px_64px] items-center gap-x-3";

/** Skip paint/layout for offscreen product rows while scrolling. */
const ROW_SCROLL_HINT =
  "[content-visibility:auto] [contain-intrinsic-size:auto_76px]";

function ProductPhotoThumb({
  name,
  photos,
}: {
  name: string;
  photos: ItemPhoto[];
}) {
  const hasUploadedPhoto = photos.length > 0;

  return (
    <div className="relative h-[51px] w-[53px] overflow-hidden rounded-[8px] bg-[#F3F3F1]">
      <ThumbImage
        src={getItemPrimaryPhoto({ photos })}
        alt={hasUploadedPhoto ? `${name} photo` : ""}
        width={53}
        height={51}
        className={hasUploadedPhoto ? "object-cover" : "object-contain p-1"}
      />
      {photos.length > 1 ? (
        <span className="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1 text-[9px] font-semibold text-white">
          {photos.length}
        </span>
      ) : null}
    </div>
  );
}

function DragHandle() {
  return (
    <span
      className="inline-flex h-5 shrink-0 flex-col items-center justify-center gap-[3px] leading-none text-[#E2E2E2]"
      aria-hidden
    >
      <span className="block h-[2px] w-[10px] rounded-full bg-current" />
      <span className="block h-[2px] w-[10px] rounded-full bg-current" />
    </span>
  );
}

type DragLayout = "mobile" | "desktop";

type DragSession = {
  id: string;
  pointerId: number;
  layout: DragLayout;
  width: number;
  offsetY: number;
  heights: Record<string, number>;
};

function moveItem(ids: string[], id: string, toIndex: number) {
  const fromIndex = ids.indexOf(id);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return ids;
  const next = ids.filter((item) => item !== id);
  next.splice(Math.min(toIndex, next.length), 0, id);
  return next;
}

function shiftsFor(
  sourceIds: string[],
  visualIds: string[],
  heights: Record<string, number>,
) {
  const sourceTop = new Map<string, number>();
  let sourceY = 0;
  for (const id of sourceIds) {
    sourceTop.set(id, sourceY);
    sourceY += heights[id] ?? 0;
  }

  const visualTop = new Map<string, number>();
  let visualY = 0;
  for (const id of visualIds) {
    visualTop.set(id, visualY);
    visualY += heights[id] ?? 0;
  }

  const shifts: Record<string, number> = {};
  for (const id of sourceIds) {
    shifts[id] = (visualTop.get(id) ?? 0) - (sourceTop.get(id) ?? 0);
  }
  return shifts;
}

function dropIndexForPointer(
  clientY: number,
  visualIds: string[],
  draggedId: string,
  heights: Record<string, number>,
  listTop: number,
  offsetY: number,
) {
  const draggedHeight = heights[draggedId] ?? 0;
  const probe = clientY - offsetY + draggedHeight / 2;
  const currentIndex = visualIds.indexOf(draggedId);
  let y = listTop;
  let target = Math.max(0, visualIds.length - 1);

  for (let index = 0; index < visualIds.length; index += 1) {
    const height = heights[visualIds[index]] ?? 0;
    if (probe <= y + height / 2) {
      target = index;
      break;
    }
    y += height;
  }

  if (currentIndex < 0 || target === currentIndex) return target;

  let currentTop = listTop;
  for (let index = 0; index < currentIndex; index += 1) {
    currentTop += heights[visualIds[index]] ?? 0;
  }

  // Stay put until the lifted row's center clearly passes the neighboring slot.
  if (target > currentIndex && probe < currentTop + draggedHeight + 8) {
    return currentIndex;
  }
  if (target < currentIndex && probe > currentTop - 8) return currentIndex;
  return target;
}

function findScrollParent(element: HTMLElement | null) {
  let node = element?.parentElement ?? null;
  while (node) {
    const style = getComputedStyle(node);
    const overflow = `${style.overflowY} ${style.overflow}`;
    if (
      /(auto|scroll)/.test(overflow) &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

const ProductAccessContext = createContext({
  canAdd: true,
  canToggleLive: true,
  canChangePlacement: true,
  canView: true,
});

function DragHandleControl({
  label,
  className,
  interactive,
  onPointerDown,
}: {
  label: string;
  className?: string;
  interactive: boolean;
  onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  if (!interactive) {
    return (
      <span className={className} aria-hidden>
        <DragHandle />
      </span>
    );
  }

  return (
    <button
      type="button"
      className={cn(
        className,
        "relative cursor-grab touch-none before:absolute before:-inset-2 active:cursor-grabbing",
      )}
      aria-label={label}
      onPointerDown={onPointerDown}
    >
      <DragHandle />
    </button>
  );
}

function ProductCells({
  layout,
  row,
  catalog,
  onToggleLive,
  onToggleLimit,
  onView,
  interactive,
  onHandlePointerDown,
}: {
  layout: DragLayout;
  row: ProductForSale;
  catalog: Item[];
  onToggleLive: (id: string, live: boolean) => void;
  onToggleLimit: (id: string, enabled: boolean) => void;
  onView: (row: ProductForSale) => void;
  interactive: boolean;
  onHandlePointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const access = useContext(ProductAccessContext);
  const display = resolveProductTableDisplay(row, catalog);
  const handle = (
    <DragHandleControl
      label={`Reorder ${display.merchandisingName}`}
      interactive={interactive && access.canChangePlacement}
      onPointerDown={onHandlePointerDown}
      className={
        layout === "mobile"
          ? "inline-flex h-5 w-8 items-center justify-start p-0 leading-none"
          : "inline-flex h-5 items-center justify-center p-0 leading-none"
      }
    />
  );

  if (layout === "mobile") {
    return (
      <>
        <div className={PRODUCT_MOBILE_COLUMNS}>
          {handle}
          <div className={cn(BODY, "min-w-0 truncate font-semibold")}>
            {display.merchandisingName}
          </div>
          <div className="flex justify-end">
            <Switch
              checked={row.live}
              disabled={!access.canToggleLive}
              label={`${row.live ? "Disable" : "Enable"} live for ${display.merchandisingName}`}
              onCheckedChange={(live) => onToggleLive(row.id, live)}
            />
          </div>
          <div className="flex justify-center">
            <LimitOrderQuantityCheckbox
              id={`limit-qty-mobile-${row.id}`}
              compact
              checked={row.limitOrderQuantityToInventory}
              disabled={!access.canToggleLive}
              onCheckedChange={(enabled) => onToggleLimit(row.id, enabled)}
            />
          </div>
          <ProductPhotoThumb
            name={display.merchandisingName}
            photos={display.photos}
          />
        </div>
        <div className="mt-2 pl-[44px]">
          <IdPill>{row.id}</IdPill>
          <div className={cn(BODY, "mt-2 min-w-0 truncate")}>
            {display.source}
          </div>
          <div className={cn(BODY, "mt-1 font-semibold")}>
            {formatSalePrice(display.salesPrice)}
            <span className="ml-2 font-medium text-[#6B6B6B]">
              {display.unitOfSales}
            </span>
          </div>
          {access.canView ? (
            <div className="mt-2 flex items-center gap-3">
              <button
                type="button"
                className={EDIT_LINK}
                onClick={() => onView(row)}
              >
                View
              </button>
            </div>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex items-center">{handle}</div>
      <div className="flex items-center">
        <IdPill>{row.id}</IdPill>
      </div>
      <div className="flex items-center">
        <Switch
          checked={row.live}
          disabled={!access.canToggleLive}
          label={`${row.live ? "Disable" : "Enable"} live for ${display.merchandisingName}`}
          onCheckedChange={(live) => onToggleLive(row.id, live)}
        />
      </div>
      <div className="flex items-center justify-center">
        <LimitOrderQuantityCheckbox
          id={`limit-qty-${row.id}`}
          compact
          checked={row.limitOrderQuantityToInventory}
          disabled={!access.canToggleLive}
          onCheckedChange={(enabled) => onToggleLimit(row.id, enabled)}
        />
      </div>
      <div className="flex items-center">
        <ProductPhotoThumb
          name={display.merchandisingName}
          photos={display.photos}
        />
      </div>
      <div
        className={cn(
          BODY,
          "flex h-5 min-w-0 items-center truncate font-semibold",
        )}
      >
        {display.merchandisingName}
      </div>
      <div className={cn(BODY, "flex h-5 min-w-0 items-center truncate")}>
        {display.source}
      </div>
      <div
        className={cn(
          BODY,
          "flex h-5 items-center font-semibold whitespace-nowrap",
        )}
      >
        {formatSalePrice(display.salesPrice)}
      </div>
      <div className={cn(BODY, "flex h-5 min-w-0 items-center truncate")}>
        {display.unitOfSales}
      </div>
      <div className="flex items-center justify-end gap-3">
        {access.canView ? (
          <button
            type="button"
            className={EDIT_LINK}
            onClick={() => onView(row)}
          >
            View
          </button>
        ) : null}
      </div>
    </>
  );
}

function formatSalePrice(value: number) {
  return formatProductSalePrice(value);
}

function sourceLogo(name: string, sources: Source[]) {
  return sources.find((source) => source.name === name)?.logoUrl ?? null;
}

function ProductDetailDrawer({
  product,
  catalog,
  sources,
  onToggleLimit,
  onClose,
}: {
  product: ProductForSale;
  catalog: Item[];
  sources: Source[];
  onToggleLimit: (id: string, enabled: boolean) => void;
  onClose: () => void;
}) {
  const access = useContext(ProductAccessContext);
  const details = resolveProductDetails(product, catalog);
  const logo = sourceLogo(details.source, sources);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      onClose();
    }

    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onClose]);

  return (
    <aside
      ref={panelRef}
      className="absolute inset-y-0 right-0 z-50 flex w-full max-w-[600px] flex-col border-l border-[#00000014] bg-white shadow-[-8px_0_32px_rgba(0,0,0,0.08)]"
      aria-label="Product details"
    >
      <div className="flex items-center justify-between px-5 pt-5 pb-3">
        <IdPill className="text-[#99A1AF]">{details.id}</IdPill>
        <IconButton aria-label="Close" onClick={onClose}>
          <X className="size-5" />
        </IconButton>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-8">
        <h2 className="text-[22px] leading-snug font-semibold text-[#111118]">
          {details.merchandisingName}
        </h2>

        <div className="mt-4 flex items-center gap-2.5">
          {logo ? (
            <div className="h-10 w-14 shrink-0 overflow-hidden rounded-[8px]">
              <ThumbImage
                src={logo}
                width={56}
                height={40}
                className="object-cover"
              />
            </div>
          ) : (
            <div className="flex h-10 w-14 shrink-0 items-center justify-center rounded-[8px] bg-[#2F6B4F] text-[11px] font-bold text-white">
              {details.source.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <div className="text-[13px] font-semibold text-[#111118]">
              {details.source}
            </div>
            <div className="text-[10px] font-semibold tracking-[0.06em] text-[#99A1AF] uppercase">
              Source
            </div>
          </div>
        </div>

        <div className="mt-5 border-t border-[#00000014] pt-4 text-[15px] font-semibold text-[#111118]">
          {formatSalePrice(details.salesPrice)}
          <span className="font-normal text-[#111118]">
            {" "}
            · {details.unitOfSales}
          </span>
        </div>

        <div className="mt-5 rounded-[10px] border border-[#00000014] px-3.5 py-3">
          <LimitOrderQuantityCheckbox
            id={`limit-qty-details-${product.id}`}
            checked={product.limitOrderQuantityToInventory}
            disabled={!access.canToggleLive}
            onCheckedChange={(enabled) => onToggleLimit(product.id, enabled)}
          />
          <p className="mt-2 text-[12px] leading-relaxed text-[#6B6B6B]">
            When this is on, customers cannot order more units than are
            currently available in inventory.
          </p>
        </div>

        {details.photos.length > 0 ? (
          <div className="mt-5 flex flex-wrap gap-2.5">
            {details.photos.slice(0, 3).map((photo) => (
              <div
                key={photo.id}
                className="h-[100px] w-[160px] shrink-0 overflow-hidden rounded-[10px] bg-[#F3F3F1]"
              >
                <ThumbImage
                  src={photo.url}
                  width={160}
                  height={100}
                  className="object-cover"
                />
              </div>
            ))}
          </div>
        ) : null}

        {details.description.trim() ? (
          <p className="mt-5 text-[13px] leading-relaxed break-words whitespace-pre-line text-[#000000]">
            {details.description}
          </p>
        ) : null}
      </div>
    </aside>
  );
}

function SubcategoryTable({
  title,
  rows,
  catalog,
  onToggleLive,
  onToggleLimit,
  onView,
  onReorder,
  onHeadingPointerDown,
}: {
  title: string;
  rows: ProductForSale[];
  catalog: Item[];
  onToggleLive: (id: string, live: boolean) => void;
  onToggleLimit: (id: string, enabled: boolean) => void;
  onView: (row: ProductForSale) => void;
  onReorder: (
    draggedId: string,
    targetId: string,
    visibleIds: string[],
  ) => void;
  onHeadingPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const access = useContext(ProductAccessContext);
  const isMdUp = useIsMdUp();
  const layout: DragLayout = isMdUp ? "desktop" : "mobile";
  const [session, setSession] = useState<DragSession | null>(null);
  const [previewIds, setPreviewIds] = useState<string[] | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const listMarkerRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const previewRef = useRef<string[] | null>(null);
  const sourceIdsRef = useRef<string[]>([]);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const onReorderRef = useRef(onReorder);
  const finishDragRef = useRef<(commit: boolean) => void>(() => {});
  const placeGhostRef = useRef<() => void>(() => {});
  const syncDropTargetRef = useRef<(clientY: number) => void>(() => {});
  const stopDragListenersRef = useRef<(() => void) | null>(null);

  const sourceIds = useMemo(() => rows.map((row) => row.id), [rows]);
  const rowById = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows],
  );
  const shifts = useMemo(
    () =>
      session
        ? shiftsFor(sourceIds, previewIds ?? sourceIds, session.heights)
        : {},
    [previewIds, session, sourceIds],
  );

  sourceIdsRef.current = sourceIds;
  previewRef.current = previewIds ?? sourceIds;
  onReorderRef.current = onReorder;
  sessionRef.current = session;

  placeGhostRef.current = () => {
    const current = sessionRef.current;
    const node = ghostRef.current;
    const pointer = pointerRef.current;
    if (!current || !node || !pointer) return;
    const row = rowRefs.current.get(current.id);
    const left = row?.getBoundingClientRect().left ?? 0;
    const top = pointer.y - current.offsetY - 6;
    node.style.width = `${row?.offsetWidth ?? current.width}px`;
    node.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  };

  syncDropTargetRef.current = (clientY: number) => {
    const current = sessionRef.current;
    if (!current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      const bounds = scroller.getBoundingClientRect();
      const edge = 72;
      const maxStep = 16;
      if (clientY < bounds.top + edge) {
        const intensity = (bounds.top + edge - clientY) / edge;
        scroller.scrollTop -= Math.ceil(maxStep * intensity);
      } else if (clientY > bounds.bottom - edge) {
        const intensity = (clientY - (bounds.bottom - edge)) / edge;
        scroller.scrollTop += Math.ceil(maxStep * intensity);
      }
    }

    const visualIds = previewRef.current ?? sourceIdsRef.current;
    const listTop = listMarkerRef.current?.getBoundingClientRect().top ?? 0;
    const index = dropIndexForPointer(
      clientY,
      visualIds,
      current.id,
      current.heights,
      listTop,
      current.offsetY,
    );
    const next = moveItem(visualIds, current.id, index);
    if (next === visualIds) return;
    previewRef.current = next;
    setPreviewIds(next);
  };

  finishDragRef.current = (commit: boolean) => {
    const current = sessionRef.current;
    if (!current) return;
    const order = previewRef.current ?? sourceIdsRef.current;
    const source = sourceIdsRef.current;
    stopDragListenersRef.current?.();
    stopDragListenersRef.current = null;
    sessionRef.current = null;
    pointerRef.current = null;
    setSession(null);
    setPreviewIds(null);
    if (!commit) return;

    const fromIndex = source.indexOf(current.id);
    const toIndex = order.indexOf(current.id);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const targetId = source[toIndex];
    if (!targetId || targetId === current.id) return;
    onReorderRef.current(current.id, targetId, source);
  };

  useLayoutEffect(() => {
    if (!session) return;
    placeGhostRef.current();
  }, [previewIds, session]);

  useEffect(() => {
    return () => {
      stopDragListenersRef.current?.();
      stopDragListenersRef.current = null;
    };
  }, []);

  // Drop an in-progress row drag if the viewport crosses the md breakpoint.
  useEffect(() => {
    finishDragRef.current(false);
  }, [layout]);

  function startDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || !access.canChangePlacement) return;
    event.preventDefault();
    const rowEl = rowRefs.current.get(id);
    if (!rowEl) return;

    const rect = rowEl.getBoundingClientRect();
    const heights: Record<string, number> = {};
    for (const row of rows) {
      heights[row.id] = rowRefs.current.get(row.id)?.offsetHeight ?? 0;
    }

    const nextSession: DragSession = {
      id,
      pointerId: event.pointerId,
      layout,
      width: rowEl.offsetWidth,
      offsetY: event.clientY - rect.top,
      heights,
    };
    sessionRef.current = nextSession;
    previewRef.current = sourceIds;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    scrollerRef.current = findScrollParent(rowEl);
    event.currentTarget.setPointerCapture(event.pointerId);

    stopDragListenersRef.current?.();
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    function onMove(pointerEvent: PointerEvent) {
      const current = sessionRef.current;
      if (!current || pointerEvent.pointerId !== current.pointerId) return;
      pointerRef.current = { x: pointerEvent.clientX, y: pointerEvent.clientY };
      placeGhostRef.current();
      syncDropTargetRef.current(pointerEvent.clientY);
    }

    function onUp(pointerEvent: PointerEvent) {
      const current = sessionRef.current;
      if (!current || pointerEvent.pointerId !== current.pointerId) return;
      finishDragRef.current(pointerEvent.type !== "pointercancel");
    }

    function onKey(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") finishDragRef.current(false);
    }

    let frame = 0;
    const tick = () => {
      if (!sessionRef.current || !pointerRef.current) return;
      placeGhostRef.current();
      syncDropTargetRef.current(pointerRef.current.y);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    stopDragListenersRef.current = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };

    setPreviewIds(sourceIds);
    setSession(nextSession);
  }

  function renderRow(row: ProductForSale, index: number) {
    const isDragging = session?.id === row.id;
    const active = Boolean(session);
    const isLast = index === rows.length - 1;

    return (
      <div
        key={row.id}
        ref={(node) => {
          if (node) rowRefs.current.set(row.id, node);
          else rowRefs.current.delete(row.id);
        }}
        className={cn(
          "relative bg-white",
          // Skip while dragging — content-visibility can skew measured row heights.
          !session && ROW_SCROLL_HINT,
          !isLast && "border-b border-[#00000014]",
          active &&
            "z-[1] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none",
          active && !isDragging && "bg-[#F4F4F1]",
          isDragging && "z-[3]",
        )}
        style={
          active
            ? { transform: `translate3d(0, ${shifts[row.id] ?? 0}px, 0)` }
            : undefined
        }
      >
        {isDragging ? (
          <div className="pointer-events-none absolute inset-x-2 inset-y-1 rounded-[8px] bg-[#DCDCD6] shadow-[inset_0_0_0_1.5px_#C4C4BE]" />
        ) : null}
        <div
          className={cn(
            layout === "desktop" ? cn(PRODUCT_COLUMNS, "py-3") : "px-4 py-3",
            isDragging && "invisible",
          )}
        >
          <ProductCells
            layout={layout}
            row={row}
            catalog={catalog}
            onToggleLive={onToggleLive}
            onToggleLimit={onToggleLimit}
            onView={onView}
            interactive
            onHandlePointerDown={(event) => startDrag(event, row.id)}
          />
        </div>
      </div>
    );
  }

  if (rows.length === 0) return null;

  const draggedRow = session ? rowById.get(session.id) : undefined;

  function renderHeading() {
    return (
      <div className="flex h-10 items-center gap-3 border-b border-[#00000014] bg-[#FBF9F9] px-4">
        {onHeadingPointerDown ? (
          <DragHandleControl
            label={`Reorder ${title}`}
            interactive
            onPointerDown={onHeadingPointerDown}
            className="inline-flex h-5 shrink-0 items-center justify-center p-0 leading-none"
          />
        ) : null}
        <h3 className="min-w-0 truncate text-[14px] font-semibold tracking-normal text-[#111118]">
          {title}
        </h3>
      </div>
    );
  }

  const listMarker = <div ref={listMarkerRef} />;

  return (
    <>
      {layout === "mobile" ? (
        <div className="overflow-hidden rounded-[12px] border border-[#00000014] bg-white">
          {renderHeading()}
          <div
            className={cn(TABLE_HEADER, PRODUCT_MOBILE_COLUMNS, "px-4 py-2")}
          >
            <span className="whitespace-nowrap">ID</span>
            <span className="min-w-0 truncate whitespace-nowrap">
              Merchandising Name
            </span>
            <span className="text-right whitespace-nowrap">Live</span>
            <span
              className="text-center whitespace-nowrap"
              title="Limit order quantity to available inventory"
            >
              Limitation
            </span>
            <span className="whitespace-nowrap">Photo</span>
          </div>
          {listMarker}
          {rows.map((row, index) => renderRow(row, index))}
        </div>
      ) : (
        <ScrollTable minWidth={1300}>
          {renderHeading()}
          <div>
            <div
              className={cn(
                PRODUCT_COLUMNS,
                TABLE_HEADER,
                PINNED_HEADER,
                "min-h-10 py-2 whitespace-nowrap shadow-[inset_0_-1px_0_#00000014]",
              )}
            >
              <span aria-hidden />
              <span>ID</span>
              <span>Live</span>
              <span
                className="text-center"
                title="Limit order quantity to available inventory"
              >
                Limitation
              </span>
              <span>Photo</span>
              <span>Merchandising Name</span>
              <span>Source</span>
              <span>Sales Price</span>
              <span>Unit of Sales</span>
              <span />
            </div>
            {listMarker}
            {rows.map((row, index) => renderRow(row, index))}
          </div>
        </ScrollTable>
      )}
      {session && draggedRow
        ? createPortal(
            <div
              ref={(node) => {
                ghostRef.current = node;
                if (node) placeGhostRef.current();
              }}
              inert
              aria-hidden
              className={cn(
                "pointer-events-none fixed top-0 left-0 z-30 bg-white shadow-[0_18px_42px_rgba(17,17,24,0.22),0_0_0_1px_rgba(17,17,24,0.08)]",
                layout === "desktop"
                  ? cn(PRODUCT_COLUMNS, "rounded-[10px] py-3")
                  : "rounded-[10px] px-4 py-3",
              )}
              style={{ width: session.width }}
            >
              <ProductCells
                layout={layout}
                row={draggedRow}
                catalog={catalog}
                onToggleLive={onToggleLive}
                onToggleLimit={onToggleLimit}
                onView={onView}
                interactive={false}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function slotHeights(ids: string[], nodes: Map<string, HTMLElement>) {
  const heights: Record<string, number> = {};
  for (const id of ids) {
    heights[id] = nodes.get(id)?.offsetHeight ?? 0;
  }
  return heights;
}

function SubcategoryStack({
  sections,
  catalog,
  onToggleLive,
  onToggleLimit,
  onView,
  onReorderProducts,
  onReorder,
}: {
  sections: Array<{ subcategory: string; rows: ProductForSale[] }>;
  catalog: Item[];
  onToggleLive: (id: string, live: boolean) => void;
  onToggleLimit: (id: string, enabled: boolean) => void;
  onView: (row: ProductForSale) => void;
  onReorderProducts: (
    subcategory: string,
    draggedId: string,
    targetId: string,
    visibleIds: string[],
  ) => void;
  onReorder: (orderedNames: string[]) => void;
}) {
  const access = useContext(ProductAccessContext);
  const [session, setSession] = useState<DragSession | null>(null);
  const [previewIds, setPreviewIds] = useState<string[] | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLDivElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const previewRef = useRef<string[] | null>(null);
  const sourceIdsRef = useRef<string[]>([]);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const onReorderRef = useRef(onReorder);
  const finishDragRef = useRef<(commit: boolean) => void>(() => {});
  const placeGhostRef = useRef<() => void>(() => {});
  const syncDropTargetRef = useRef<(clientY: number) => void>(() => {});
  const stopDragListenersRef = useRef<(() => void) | null>(null);

  const sourceIds = useMemo(
    () => sections.map((section) => section.subcategory),
    [sections],
  );
  const titleById = useMemo(
    () =>
      new Map(
        sections.map((section) => [
          section.subcategory,
          formatSubcategoryTitle(section.subcategory),
        ]),
      ),
    [sections],
  );
  const shifts = useMemo(
    () =>
      session
        ? shiftsFor(sourceIds, previewIds ?? sourceIds, session.heights)
        : {},
    [previewIds, session, sourceIds],
  );
  const canReorder = sections.length > 1;

  sourceIdsRef.current = sourceIds;
  previewRef.current = previewIds ?? sourceIds;
  onReorderRef.current = onReorder;
  sessionRef.current = session;

  placeGhostRef.current = () => {
    const current = sessionRef.current;
    const node = ghostRef.current;
    const pointer = pointerRef.current;
    if (!current || !node || !pointer) return;
    const section = sectionRefs.current.get(current.id);
    const left = section?.getBoundingClientRect().left ?? 0;
    const top = pointer.y - current.offsetY - 6;
    node.style.width = `${section?.offsetWidth ?? current.width}px`;
    node.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  };

  syncDropTargetRef.current = (clientY: number) => {
    const current = sessionRef.current;
    if (!current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      const bounds = scroller.getBoundingClientRect();
      const edge = 72;
      const maxStep = 16;
      if (clientY < bounds.top + edge) {
        const intensity = (bounds.top + edge - clientY) / edge;
        scroller.scrollTop -= Math.ceil(maxStep * intensity);
      } else if (clientY > bounds.bottom - edge) {
        const intensity = (clientY - (bounds.bottom - edge)) / edge;
        scroller.scrollTop += Math.ceil(maxStep * intensity);
      }
    }

    const visualIds = previewRef.current ?? sourceIdsRef.current;
    const listTop = markerRef.current?.getBoundingClientRect().top ?? 0;
    const index = dropIndexForPointer(
      clientY,
      visualIds,
      current.id,
      current.heights,
      listTop,
      current.offsetY,
    );
    const next = moveItem(visualIds, current.id, index);
    if (next === visualIds) return;
    previewRef.current = next;
    setPreviewIds(next);
  };

  finishDragRef.current = (commit: boolean) => {
    const current = sessionRef.current;
    if (!current) return;
    const order = previewRef.current ?? sourceIdsRef.current;
    const source = sourceIdsRef.current;
    stopDragListenersRef.current?.();
    stopDragListenersRef.current = null;
    sessionRef.current = null;
    pointerRef.current = null;
    setSession(null);
    setPreviewIds(null);
    if (!commit) return;
    if (order.join("\0") === source.join("\0")) return;
    onReorderRef.current(order);
  };

  useLayoutEffect(() => {
    if (!session) return;
    placeGhostRef.current();
  }, [previewIds, session]);

  useEffect(() => {
    return () => {
      stopDragListenersRef.current?.();
      stopDragListenersRef.current = null;
    };
  }, []);

  function startDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || !canReorder || !access.canChangePlacement) return;
    event.preventDefault();
    const sectionEl = sectionRefs.current.get(id);
    const listEl = listRef.current;
    if (!sectionEl || !listEl) return;

    const rect = sectionEl.getBoundingClientRect();
    const nextSession: DragSession = {
      id,
      pointerId: event.pointerId,
      layout: "desktop",
      width: sectionEl.offsetWidth,
      offsetY: event.clientY - rect.top,
      heights: slotHeights(sourceIds, sectionRefs.current),
    };
    sessionRef.current = nextSession;
    previewRef.current = sourceIds;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    scrollerRef.current = findScrollParent(listEl);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone if the gesture ends immediately.
    }

    stopDragListenersRef.current?.();
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    function onMove(pointerEvent: PointerEvent) {
      const current = sessionRef.current;
      if (!current || pointerEvent.pointerId !== current.pointerId) return;
      pointerRef.current = { x: pointerEvent.clientX, y: pointerEvent.clientY };
      placeGhostRef.current();
      syncDropTargetRef.current(pointerEvent.clientY);
    }

    function onUp(pointerEvent: PointerEvent) {
      const current = sessionRef.current;
      if (!current || pointerEvent.pointerId !== current.pointerId) return;
      finishDragRef.current(pointerEvent.type !== "pointercancel");
    }

    function onKey(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") finishDragRef.current(false);
    }

    let frame = 0;
    const tick = () => {
      if (!sessionRef.current || !pointerRef.current) return;
      placeGhostRef.current();
      syncDropTargetRef.current(pointerRef.current.y);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    stopDragListenersRef.current = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };

    setPreviewIds(sourceIds);
    setSession(nextSession);
  }

  if (sections.length === 0) return null;

  const draggedTitle = session ? titleById.get(session.id) : undefined;

  return (
    <>
      <div>
        <div ref={markerRef} className="h-0" />
        <div ref={listRef} className="flex flex-col">
          {sections.map((section) => {
            const isDragging = session?.id === section.subcategory;
            const active = Boolean(session);
            return (
              <div
                key={section.subcategory || "other"}
                ref={(node) => {
                  if (node) sectionRefs.current.set(section.subcategory, node);
                  else sectionRefs.current.delete(section.subcategory);
                }}
                className={cn(
                  "relative pb-4 last:pb-0",
                  active &&
                    "z-[1] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none",
                  isDragging && "z-[3]",
                )}
                style={
                  active
                    ? {
                        transform: `translate3d(0, ${shifts[section.subcategory] ?? 0}px, 0)`,
                      }
                    : undefined
                }
              >
                {isDragging ? (
                  <div className="pointer-events-none absolute inset-x-2 inset-y-1 rounded-[12px] bg-[#DCDCD6] shadow-[inset_0_0_0_1.5px_#C4C4BE]" />
                ) : null}
                <div
                  className={cn(isDragging && "pointer-events-none invisible")}
                >
                  <SubcategoryTable
                    title={formatSubcategoryTitle(section.subcategory)}
                    rows={section.rows}
                    catalog={catalog}
                    onToggleLive={onToggleLive}
                    onToggleLimit={onToggleLimit}
                    onView={onView}
                    onReorder={(draggedId, targetId, visibleIds) =>
                      onReorderProducts(
                        section.subcategory,
                        draggedId,
                        targetId,
                        visibleIds,
                      )
                    }
                    onHeadingPointerDown={
                      canReorder && access.canChangePlacement
                        ? (event) => startDrag(event, section.subcategory)
                        : undefined
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {session && draggedTitle
        ? createPortal(
            <div
              ref={(node) => {
                ghostRef.current = node;
                if (node) placeGhostRef.current();
              }}
              inert
              aria-hidden
              className="pointer-events-none fixed top-0 left-0 z-30 flex h-10 items-center gap-3 rounded-[12px] border border-[#00000014] bg-[#FBF9F9] px-4 shadow-[0_18px_42px_rgba(17,17,24,0.22)]"
              style={{ width: session.width }}
            >
              <DragHandle />
              <h3 className="min-w-0 truncate text-[14px] font-semibold tracking-normal text-[#111118]">
                {draggedTitle}
              </h3>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export default function ProductsForSalePage() {
  useDocumentTitle("Products For Sale");
  const { sessionPermissions } = useRolesUsers();
  const productAccess = useMemo(
    () => ({
      canAdd: sessionPermissions.productsAddItem,
      canToggleLive: sessionPermissions.productsToggleLive,
      canChangePlacement: sessionPermissions.productsChangePlacement,
      canView: sessionPermissions.productsView,
    }),
    [sessionPermissions],
  );

  const {
    products,
    setProducts,
    items: catalog,
    sources,
    categories,
    setCategories,
    subcategoryRecords,
    setSubcategoryRecords,
    subcategoriesByCategory,
  } = useAppCatalog();
  const { ready: catalogReady } = useCatalogSlice([
    "products",
    "items",
    "categories",
    "subcategories",
    "sources",
    "distributors",
  ]);
  const { notifyApiError, showSuccess } = useApiFeedback();
  const [search, setSearch] = useState("");
  const [subcategoryFilter, setSubcategoryFilter] = useState("");
  const [distributorFilter, setDistributorFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const categoryNames = useMemo(
    () => categoryNamesFromCatalog(categories),
    [categories],
  );
  const tabs = useMemo(() => ["All", ...categoryNames], [categoryNames]);
  const [tab, setTab] = useState("All");
  const [addOpen, setAddOpen] = useState(false);
  const [viewing, setViewing] = useState<ProductForSale | null>(null);

  const distributorOptions = useMemo(
    () => uniqueProductFieldValues(products, "distributor", catalog),
    [catalog, products],
  );
  const sourceOptions = useMemo(
    () => uniqueProductFieldValues(products, "source", catalog),
    [catalog, products],
  );

  const activeCategory = tab === "All" ? "" : tab;

  const subcategoryOptions = useMemo(() => {
    if (activeCategory) {
      return subcategoriesForCategory(subcategoriesByCategory, activeCategory);
    }
    return Array.from(
      new Set(Object.values(subcategoriesByCategory).flatMap((names) => names)),
    ).sort((a, b) => String(a ?? "").localeCompare(String(b ?? "")));
  }, [activeCategory, subcategoriesByCategory]);

  useEffect(() => {
    if (subcategoryFilter && !subcategoryOptions.includes(subcategoryFilter)) {
      setSubcategoryFilter("");
    }
  }, [subcategoryFilter, subcategoryOptions]);

  const filterCriteria = useMemo(
    () => ({
      query: search,
      tab,
      subcategory: subcategoryFilter,
      distributor: distributorFilter,
      source: sourceFilter,
    }),
    [distributorFilter, search, sourceFilter, subcategoryFilter, tab],
  );

  const filtered = useMemo(
    () => filterProductsForSale(products, filterCriteria, catalog),
    [catalog, filterCriteria, products],
  );

  const listWindow = usePagedList(
    filtered,
    `${search}|${tab}|${subcategoryFilter}|${distributorFilter}|${sourceFilter}`,
  );

  const grouped = useMemo(
    () =>
      groupProductsForSale(
        listWindow.visible,
        catalog,
        subcategoriesByCategory,
        categoryNames,
      ),
    [catalog, categoryNames, listWindow.visible, subcategoriesByCategory],
  );

  const viewingProduct = useMemo(() => {
    if (!viewing) return null;
    return products.find((product) => product.id === viewing.id) ?? viewing;
  }, [products, viewing]);

  const excludedItemIds = useMemo(() => {
    const set = new Set<string>();
    for (const product of products) {
      if (product.itemId) set.add(product.itemId);
      const linked = findByEntityRef(catalog, product.itemId);
      if (linked) {
        set.add(linked.id);
        if (linked.recordId) set.add(linked.recordId);
      }
    }
    return set;
  }, [products, catalog]);

  function selectTab(nextTab: string) {
    setTab(nextTab);
    setSubcategoryFilter("");
  }

  useEffect(() => {
    if (
      tab !== "All" &&
      categoryNames.length > 0 &&
      !categoryNames.includes(tab)
    ) {
      setTab("All");
    }
  }, [categoryNames, tab]);

  function toggleLive(id: string, live: boolean) {
    if (!productAccess.canToggleLive) return;
    const target = products.find((row) => row.id === id);
    setProducts((current) =>
      current.map((row) => (row.id === id ? { ...row, live } : row)),
    );
    setViewing((current) =>
      current?.id === id ? { ...current, live } : current,
    );
    const pathId = target ? recordRef(target) : undefined;
    if (isApiConfigured() && target && !pathId) {
      setProducts((current) =>
        current.map((row) => (row.id === id ? { ...row, live: !live } : row)),
      );
      setViewing((current) =>
        current?.id === id ? { ...current, live: !live } : current,
      );
      notifyApiError(
        new Error("This product is not linked to a server record."),
        "Failed to update live status.",
      );
    } else if (isApiConfigured() && target && pathId) {
      void productsApi.update(pathId, { isLive: live }).catch((error) => {
        setProducts((current) =>
          current.map((row) => (row.id === id ? { ...row, live: !live } : row)),
        );
        setViewing((current) =>
          current?.id === id ? { ...current, live: !live } : current,
        );
        notifyApiError(error, "Failed to update live status.");
      });
    }
  }

  function toggleLimit(id: string, enabled: boolean) {
    if (!productAccess.canToggleLive) return;
    const target = products.find((row) => row.id === id);
    const apply = (value: boolean) => {
      setProducts((current) =>
        current.map((row) =>
          row.id === id
            ? { ...row, limitOrderQuantityToInventory: value }
            : row,
        ),
      );
      setViewing((current) =>
        current?.id === id
          ? { ...current, limitOrderQuantityToInventory: value }
          : current,
      );
    };
    apply(enabled);
    if (target) {
      persistLimitOrderQuantityToInventory(enabled, target.id, target.recordId);
    }
    const pathId = target ? recordRef(target) : undefined;
    if (isApiConfigured() && target && !pathId) {
      apply(!enabled);
      persistLimitOrderQuantityToInventory(
        !enabled,
        target.id,
        target.recordId,
      );
      notifyApiError(
        new Error("This product is not linked to a server record."),
        "Failed to update inventory limit.",
      );
    } else if (isApiConfigured() && target && pathId) {
      void productsApi
        .update(pathId, {
          limitOrderQuantityToAvailableInventory: enabled,
          limitOrderQuantityToInventory: enabled,
        })
        .then(async () => {
          const saved = await confirmLimitOrderQuantitySaved(
            pathId,
            enabled,
            productsApi.get,
          );
          if (!saved) {
            throw new Error("The server did not save the inventory limit.");
          }
        })
        .catch((error) => {
          apply(!enabled);
          persistLimitOrderQuantityToInventory(
            !enabled,
            target.id,
            target.recordId,
          );
          notifyApiError(error, "Failed to update inventory limit.");
        });
    }
  }

  function handleReorder(
    category: string,
    subcategory: string,
    draggedId: string,
    targetId: string,
    visibleIds: string[],
  ) {
    if (!productAccess.canChangePlacement) return;
    const next = reorderProductsInSubcategory(
      products,
      category,
      subcategory,
      draggedId,
      targetId,
      visibleIds,
      catalog,
    );
    if (next === products) return;
    const reorderedIds = new Set(visibleIds);
    const previousOrder = new Map(
      products
        .filter((product) => reorderedIds.has(product.id))
        .map((product) => [product.id, product.sortOrder] as const),
    );
    setProducts(next);
    if (!isApiConfigured()) return;
    const positions = next.flatMap((product) => {
      if (!reorderedIds.has(product.id)) return [];
      const id = recordRef(product);
      return id ? [{ id, position: product.sortOrder }] : [];
    });
    if (!positions.length) return;
    void productsApi.reorder(positions).catch((error) => {
      // Roll back only the reordered rows so later edits are kept.
      setProducts((current) =>
        current.map((product) => {
          const sortOrder = previousOrder.get(product.id);
          return sortOrder === undefined ? product : { ...product, sortOrder };
        }),
      );
      notifyApiError(error, "Failed to reorder products.");
    });
  }

  function handleSubcategoryReorder(category: string, orderedNames: string[]) {
    if (!productAccess.canChangePlacement) return;
    const previous = subcategoryRecords;
    const next = applyVisibleSubcategoryOrder(previous, category, orderedNames);
    if (next === previous) return;
    setSubcategoryRecords(next);
    if (!isApiConfigured()) return;
    const items = subcategoryReorderPayload(next, category);
    if (!items.length) return;
    void subcategoriesApi.reorder(items).catch((error) => {
      setSubcategoryRecords(previous);
      notifyApiError(error, "Failed to reorder subcategories.");
    });
  }

  function handleCategoryReorder(orderedNames: string[]) {
    if (!productAccess.canChangePlacement) return;
    const previous = categories;
    const base =
      previous.length > 0
        ? previous
        : orderedNames.map((name, index) => ({
            name,
            position: index + 1,
          }));
    const next = applyCategoryNameOrder(base, orderedNames);
    if (next === previous) return;
    setCategories(next);
    if (!isApiConfigured()) {
      saveOfflineCategoryOrder(orderedNames);
      return;
    }
    const items = categoryReorderPayload(next);
    if (!items.length) {
      setCategories(previous);
      notifyApiError(
        new Error("Categories are not linked to server records yet."),
        "Failed to reorder categories.",
      );
      return;
    }
    void categoriesApi.reorder(items).catch((error) => {
      setCategories(previous);
      notifyApiError(error, "Failed to reorder categories.");
    });
  }

  async function handleAdd(item: Item) {
    const errors = validateAddProductForSale({
      selectedItemId: item.id,
      catalog,
      existingProducts: products,
    });
    if (errors.item) return;

    const draft = productFromItem(
      item,
      nextProductId(products),
      nextProductSortOrder(products),
    );

    if (isApiConfigured()) {
      try {
        const created = await productsApi.create(
          toCreateProductPayload(draft, catalog),
        );
        const mapped = mapApiProductToProductForSale(created, 0, catalog);
        setProducts((current) => [...current, { ...draft, ...mapped }]);
        showSuccess("Product added.");
        return;
      } catch (error) {
        notifyApiError(error, "Failed to add product.");
        throw error;
      }
    }

    setProducts((current) => [...current, draft]);
  }

  return (
    <ProductAccessContext.Provider value={productAccess}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
        <Header
          title="Products For Sale"
          toolbar={
            <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
              <SearchField
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search"
                aria-label="Search"
              />

              <Select
                value={subcategoryFilter}
                onChange={setSubcategoryFilter}
                className="w-full sm:w-[150px]"
                aria-label="Subcategory"
                placeholder="Subcategory"
                options={[
                  { value: "", label: "Subcategory" },
                  ...subcategoryOptions.map((subcategory) => ({
                    value: subcategory,
                    label: subcategory,
                  })),
                ]}
              />

              <Select
                value={distributorFilter}
                onChange={setDistributorFilter}
                className="w-full sm:w-[150px]"
                aria-label="Distributor"
                placeholder="Distributor"
                options={[
                  { value: "", label: "Distributor" },
                  ...distributorOptions.map((name) => ({
                    value: name,
                    label: name,
                  })),
                ]}
              />

              <Select
                value={sourceFilter}
                onChange={setSourceFilter}
                className="w-full sm:w-[160px]"
                aria-label="Source"
                placeholder="Source"
                options={[
                  { value: "", label: "Source" },
                  ...sourceOptions.map((name) => ({
                    value: name,
                    label: name,
                  })),
                ]}
              />

              {productAccess.canAdd ? (
                <Button
                  variant="primary"
                  onClick={() => setAddOpen(true)}
                  className="w-full sm:ml-auto sm:w-auto"
                >
                  <Plus size={14} />
                  Add Product for Sale
                </Button>
              ) : null}
            </div>
          }
          below={
            <DraggableCategoryTabs
              aria-label="Product categories"
              categories={categoryNames}
              value={tabs.includes(tab) ? tab : "All"}
              onChange={selectTab}
              onReorder={handleCategoryReorder}
              canReorder={productAccess.canChangePlacement}
            />
          }
        />

        <div className="relative min-h-0 flex-1 bg-[#FAFAFA]">
          <div className="h-full overflow-auto px-4 py-5 md:px-7 md:py-5">
            {!catalogReady ? (
              <AppLoader variant="table" label="Loading products" />
            ) : filtered.length === 0 || grouped.length === 0 ? (
              <EmptyStateBox
                variant="dashed"
                className="rounded-[10px] bg-white px-6 py-16 text-[14px]"
              >
                {getProductsForSaleEmptyMessage(
                  products.length,
                  filterCriteria,
                )}
              </EmptyStateBox>
            ) : (
              <div className="space-y-8">
                {grouped.map(({ category, subcategories }) => {
                  const known = new Set(
                    subcategoriesForCategory(
                      subcategoriesByCategory,
                      category,
                    ).map((name) => name.trim().toLowerCase()),
                  );
                  const sortable = subcategories.filter((section) =>
                    known.has(section.subcategory.trim().toLowerCase()),
                  );
                  const rest = subcategories.filter(
                    (section) =>
                      !known.has(section.subcategory.trim().toLowerCase()),
                  );
                  return (
                    <section key={category}>
                      <h2 className="mb-3 text-[18px] font-semibold text-[#111118]">
                        {category}
                      </h2>
                      <SubcategoryStack
                        sections={sortable}
                        catalog={catalog}
                        onToggleLive={toggleLive}
                        onToggleLimit={toggleLimit}
                        onView={setViewing}
                        onReorderProducts={(
                          subcategory,
                          draggedId,
                          targetId,
                          visibleIds,
                        ) =>
                          handleReorder(
                            category,
                            subcategory,
                            draggedId,
                            targetId,
                            visibleIds,
                          )
                        }
                        onReorder={(orderedNames) =>
                          handleSubcategoryReorder(category, orderedNames)
                        }
                      />
                      {rest.length > 0 ? (
                        <div
                          className={cn(
                            sortable.length > 0 && "mt-4",
                            "space-y-4",
                          )}
                        >
                          {rest.map(({ subcategory, rows }) => (
                            <SubcategoryTable
                              key={`${category}-${subcategory || "other"}`}
                              title={formatSubcategoryTitle(subcategory)}
                              rows={rows}
                              catalog={catalog}
                              onToggleLive={toggleLive}
                              onToggleLimit={toggleLimit}
                              onView={setViewing}
                              onReorder={(draggedId, targetId, visibleIds) =>
                                handleReorder(
                                  category,
                                  subcategory,
                                  draggedId,
                                  targetId,
                                  visibleIds,
                                )
                              }
                            />
                          ))}
                        </div>
                      ) : null}
                    </section>
                  );
                })}
                <PaginationBar
                  page={listWindow.page}
                  total={listWindow.total}
                  pageSize={listWindow.pageSize}
                  onPageChange={listWindow.setPage}
                  onPageSizeChange={listWindow.setPageSize}
                />
              </div>
            )}
          </div>

          <AddProductForSaleModal
            open={addOpen}
            onClose={() => setAddOpen(false)}
            onAdd={handleAdd}
            catalog={catalog}
            existingProducts={products}
            excludedItemIds={excludedItemIds}
          />

          {viewingProduct ? (
            <ProductDetailDrawer
              product={viewingProduct}
              catalog={catalog}
              sources={sources}
              onToggleLimit={toggleLimit}
              onClose={() => setViewing(null)}
            />
          ) : null}
        </div>
      </div>
    </ProductAccessContext.Provider>
  );
}
