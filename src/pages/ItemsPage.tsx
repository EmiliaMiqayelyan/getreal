import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Plus } from "lucide-react";

import { AddItemModal } from "@/components/items/AddItemModal";
import { Header } from "@/components/layout/AdminHeader";
import { DescriptionHover as PreorderHover } from "@/components/shared/DescriptionHover";
import { ExportButton } from "@/components/shared/ExportButton";
import { IdPill } from "@/components/ui/Badge";
import { AppLoader } from "@/components/ui/AppLoader";
import { Button } from "@/components/ui/Button";
import { EmptyStateBox } from "@/components/ui/EmptyStateBox";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { useAppCatalog, useCatalogSlice } from "@/context/AppCatalogContext";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useAbortableEffect } from "@/hooks/useAbortableEffect";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useFloatingMenu } from "@/hooks/useFloatingMenu";
import { usePagedList } from "@/hooks/usePagedList";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import {
  categoriesApi,
  isApiConfigured,
  itemsApi,
  mapApiItemToItem,
  mapApiProductToProductForSale,
  productsApi,
  resolveItemPhotoUrls,
  toCreateItemPayload,
} from "@/lib/api";
import {
  dollarsToCents,
  findCategoryIdByName,
  findSubcategoryIdByName,
} from "@/lib/api/mappers";
import {
  confirmLimitOrderQuantitySaved,
  persistLimitOrderQuantityToInventory,
} from "@/utils/inventoryOrderLimit";
import type { CatalogSubcategory } from "@/lib/api/types";
import type { ExportRequest } from "@/types/export";
import { exportFilename } from "@/utils/csvExport";
import { type Item } from "@/types/item";
import { categoryNamesFromCatalog } from "@/utils/categories";
import type { ProductForSale } from "@/types/productForSale";
import { cn } from "@/utils/cn";
import { findByEntityRef, recordRef } from "@/utils/entityIds";
import { floatingMenuStyle } from "@/utils/floatingMenu";
import {
  calcFinalMarginPercent,
  calcPricingBreakdown,
} from "@/utils/itemPricing";
import {
  downloadItemsCsv,
  getItemPrimaryPhoto,
  getItemSaleUnit,
  nextItemId,
} from "@/utils/items";
import { subcategoriesForCategory } from "@/utils/subcategories";
const EDIT_LINK =
  "cursor-pointer text-[13px] font-semibold text-[#2165D4] hover:underline";
const SECONDARY = "text-[12px] font-medium leading-[18px] text-[#6B718099]";
const VIEW_DESCRIPTION_LINK =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-[12px] font-medium italic underline leading-[18px] text-[#6B718099] hover:opacity-80";
const BODY = "text-[13px] leading-[18px] font-medium text-[#111118]";

const GRID =
  "grid grid-cols-[112px_64px_minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.95fr)_minmax(0,0.85fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_96px_minmax(48px,1fr)] items-center gap-3";

/** Item responses reference subcategories by UUID, while catalog ids may be codes. */
function subcategoryNamesById(records: CatalogSubcategory[]) {
  const map = new Map<string, string>();
  for (const entry of records) {
    if (!entry.name) continue;
    if (entry.recordId) map.set(entry.recordId, entry.name);
    if (entry.id) map.set(entry.id, entry.name);
  }
  return map;
}

function sameSavedItem(row: Item, savedItem: Item) {
  const recordId = savedItem.recordId;
  return (
    row.id === savedItem.id ||
    (recordId != null && (row.recordId === recordId || row.id === recordId)) ||
    (row.recordId != null && row.recordId === savedItem.id)
  );
}

function upsertCreatedItem(current: Item[], savedItem: Item): Item[] {
  const index = current.findIndex((row) => sameSavedItem(row, savedItem));
  if (index >= 0) {
    return current.map((row, rowIndex) =>
      rowIndex === index ? savedItem : row,
    );
  }
  return [savedItem, ...current];
}

/** Keep a just-saved row on the first page of its new category tab. */
function placeSavedItemFirst(current: Item[], savedItem: Item): Item[] {
  return [
    savedItem,
    ...current.filter((row) => !sameSavedItem(row, savedItem)),
  ];
}

function promoteLinkedProducts(
  current: ProductForSale[],
  item: Item,
): ProductForSale[] {
  const linked: ProductForSale[] = [];
  const rest: ProductForSale[] = [];
  for (const product of current) {
    if (!findByEntityRef([item], product.itemId)) {
      rest.push(product);
      continue;
    }
    linked.push({
      ...product,
      category: item.category,
      subcategory: item.subcategory,
    });
  }
  if (linked.length === 0) return current;
  return [...linked, ...rest];
}

function formatSalePrice(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `$${value.toFixed(2)}`;
}

/** Sale price lives on /products; keep it in sync when saving an item. */
async function upsertItemSaleProduct(
  item: Item,
  itemRecordId: string,
  existingProducts: ProductForSale[],
): Promise<ProductForSale | null> {
  if (!item.sellingPrice || item.sellingPrice <= 0) return null;

  const pricing = calcPricingBreakdown({
    sourcePer: item.sourcePer,
    caseBy: item.caseBy,
    buyingPrice: item.buyingPrice,
    pieceWeightOz: item.pieceWeightOz,
    caseWeightLbs: item.caseWeightLbs,
    piecesPerCase: item.contents,
  });
  const finalMargin = calcFinalMarginPercent(
    item.sellingPrice,
    pricing.costPerPiece,
  );

  const body = {
    itemId: itemRecordId,
    merchandisingName: item.merchandisingName.trim(),
    sellingPrice: dollarsToCents(item.sellingPrice),
    description: item.description.trim() || undefined,
    marginSugPrice: dollarsToCents(pricing.suggestedPrice),
    finalMargin: `${finalMargin.toFixed(2)}%`,
  };

  const existing = existingProducts.find(
    (product) =>
      product.itemId === item.id ||
      product.itemId === itemRecordId ||
      (item.recordId != null && product.itemId === item.recordId),
  );

  const productPathId = existing ? recordRef(existing) : undefined;
  if (existing && !productPathId) {
    throw new Error(
      "This product is not linked to a server record. Reload the page and try again.",
    );
  }

  const catalog = [{ ...item, recordId: itemRecordId }];

  if (existing) {
    const saved = await productsApi.update(productPathId!, {
      ...body,
      isLive: existing.live,
      limitOrderQuantityToInventory: existing.limitOrderQuantityToInventory,
    });
    return {
      ...mapApiProductToProductForSale(saved, 0, catalog),
      live: existing.live,
      limitOrderQuantityToInventory: existing.limitOrderQuantityToInventory,
    };
  }

  const saved = await productsApi.create({
    ...body,
    isLive: false,
    limitOrderQuantityToInventory: false,
  });
  return {
    ...mapApiProductToProductForSale(saved, 0, catalog),
    live: false,
    limitOrderQuantityToInventory: false,
  };
}

function SourceCell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        className="h-6 w-px shrink-0 self-center bg-[#E0E0DC]"
        aria-hidden
      />
      <div className={cn(BODY, "min-w-0 truncate")}>{children}</div>
    </div>
  );
}

function DescriptionHover({ description }: { description: string }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef(0);
  const box = useFloatingMenu(open, btnRef, panelRef, {
    width: 300,
    gap: 8,
    maxHeight: 280,
  });

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  function show() {
    window.clearTimeout(hideTimer.current);
    setOpen(true);
  }

  function hide() {
    hideTimer.current = window.setTimeout(() => setOpen(false), 140);
  }

  if (!description.trim()) {
    return <span className={SECONDARY}>—</span>;
  }

  return (
    <div
      className="relative justify-self-start"
      onMouseEnter={show}
      onMouseLeave={hide}
    >
      <button
        ref={btnRef}
        type="button"
        className={VIEW_DESCRIPTION_LINK}
        aria-haspopup="true"
        aria-expanded={open}
      >
        View description
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="tooltip"
          className="fixed z-50 overflow-y-auto rounded-[10px] border border-[#00000014] bg-white px-3.5 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
          style={floatingMenuStyle(box)}
          onMouseEnter={show}
          onMouseLeave={hide}
        >
          <div className="mb-1.5 text-[10px] font-semibold tracking-[0.06em] text-[#8A8A8A] uppercase">
            Description
          </div>
          <p className="text-[12px] leading-relaxed whitespace-pre-wrap text-[#111118]">
            {description}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function PhotoThumb({ item }: { item: Item }) {
  const src = getItemPrimaryPhoto(item);
  const hasUploadedPhoto = item.photos.length > 0;

  return (
    <div className="relative h-[51px] w-[53px] overflow-hidden rounded-[8px] bg-[#F3F3F1]">
      <img
        src={src}
        alt={item.name}
        className={cn(
          "size-full",
          hasUploadedPhoto ? "object-cover" : "object-contain p-1",
        )}
      />
      {item.photos.length > 1 ? (
        <span className="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1 text-[9px] font-semibold text-white">
          {item.photos.length}
        </span>
      ) : null}
    </div>
  );
}

export default function ItemsPage() {
  useDocumentTitle("Items");
  const { sessionPermissions } = useRolesUsers();
  const canCreate = sessionPermissions.itemsCreate;
  const canEdit = sessionPermissions.itemsEdit;
  const canRemove = sessionPermissions.itemsRemove;
  const canEditPricing = sessionPermissions.itemsEditPricing;
  const canOpenItem = canEdit || canRemove || canEditPricing;
  const canToggleInventoryLimit = sessionPermissions.productsToggleLive;

  const apiConfigured = isApiConfigured();
  const {
    items: catalogRows,
    setItems,
    products,
    setProducts,
    distributors,
    sources,
    categories,
    subcategoryRecords,
    subcategoriesByCategory,
  } = useAppCatalog();
  const { ready: catalogReady } = useCatalogSlice(
    apiConfigured
      ? ["categories", "subcategories", "distributors", "sources", "products"]
      : [
          "items",
          "categories",
          "subcategories",
          "distributors",
          "sources",
          "products",
        ],
  );
  const { notifyApiError, showSuccess } = useApiFeedback();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [subcategoryFilter, setSubcategoryFilter] = useState("");
  const [distributorFilter, setDistributorFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_LIMIT);
  const [total, setTotal] = useState(0);
  const [remoteRows, setRemoteRows] = useState<Item[]>([]);
  const [clientRows, setClientRows] = useState<Item[]>([]);
  const [loading, setLoading] = useState(apiConfigured);
  const [reloadKey, setReloadKey] = useState(0);
  const categoryNames = useMemo(
    () => categoryNamesFromCatalog(categories),
    [categories],
  );
  const tabs = useMemo(() => ["All", ...categoryNames], [categoryNames]);
  const [tab, setTab] = useState("All");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const itemSaveLock = useRef(false);
  const editRequestRef = useRef(0);

  const salePriceByItemRef = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of products) {
      if (!(product.salesPrice > 0) || !product.itemId) continue;
      map.set(product.itemId, product.salesPrice);
    }
    return map;
  }, [products]);

  function displaySalePrice(row: Item) {
    if (row.sellingPrice > 0) return row.sellingPrice;
    return (
      salePriceByItemRef.get(row.id) ??
      (row.recordId ? salePriceByItemRef.get(row.recordId) : undefined) ??
      0
    );
  }

  const distributorOptions = useMemo(() => {
    const names = apiConfigured
      ? distributors.map((entry) => entry.name)
      : catalogRows.map((row) => row.distributor);
    return Array.from(new Set(names.filter(Boolean))).sort();
  }, [apiConfigured, catalogRows, distributors]);

  const sourceOptions = useMemo(() => {
    const names = apiConfigured
      ? sources.map((entry) => entry.name)
      : catalogRows.map((row) => row.source.trim());
    return Array.from(
      new Set(names.filter((source) => source.length > 0 && source !== "—")),
    ).sort((a, b) => a.localeCompare(b));
  }, [apiConfigured, catalogRows, sources]);

  const activeCategory = tab === "All" ? "" : tab;

  const subcategoryOptions = useMemo(() => {
    if (activeCategory) {
      return subcategoriesForCategory(subcategoriesByCategory, activeCategory);
    }
    return Array.from(
      new Set(Object.values(subcategoriesByCategory).flatMap((names) => names)),
    ).sort((a, b) => a.localeCompare(b));
  }, [activeCategory, subcategoriesByCategory]);

  useEffect(() => {
    if (subcategoryFilter && !subcategoryOptions.includes(subcategoryFilter)) {
      setSubcategoryFilter("");
    }
  }, [subcategoryFilter, subcategoryOptions]);

  const selectedDistributorId = distributors.find(
    (entry) => entry.name === distributorFilter,
  )?.recordId;
  const selectedSourceId = sources.find(
    (entry) => entry.name === sourceFilter,
  )?.recordId;
  const selectedCategoryId =
    tab === "All" ? undefined : findCategoryIdByName(categories, tab);
  const selectedSubcategoryId =
    subcategoryFilter && tab !== "All"
      ? findSubcategoryIdByName(subcategoryRecords, tab, subcategoryFilter)
      : undefined;
  const clientFiltersActive = Boolean(
    (distributorFilter && !selectedDistributorId) ||
    (sourceFilter && !selectedSourceId) ||
    (subcategoryFilter && !selectedSubcategoryId),
  );
  const clientPaged = !apiConfigured || clientFiltersActive;
  const rows = apiConfigured
    ? clientFiltersActive
      ? clientRows
      : remoteRows
    : catalogRows;

  const itemMapOptions = useMemo(
    () => ({
      categoriesById: new Map(
        categories
          .filter((entry) => entry.id && entry.name)
          .map((entry) => [entry.id as string, entry.name as string]),
      ),
      subcategoriesById: subcategoryNamesById(subcategoryRecords),
      distributorsById: new Map(
        distributors.flatMap((entry) =>
          entry.recordId ? [[entry.recordId, entry.name] as const] : [],
        ),
      ),
      sourcesById: new Map(
        sources.flatMap((entry) =>
          entry.recordId ? [[entry.recordId, entry.name] as const] : [],
        ),
      ),
    }),
    [categories, distributors, sources, subcategoryRecords],
  );

  const mapItems = useCallback(
    (items: Parameters<typeof mapApiItemToItem>[0][]) =>
      items.map((item, index) => mapApiItemToItem(item, index, itemMapOptions)),
    [itemMapOptions],
  );

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesQuery =
        !clientPaged ||
        !normalized ||
        row.name.toLowerCase().includes(normalized) ||
        row.merchandisingName.toLowerCase().includes(normalized);
      const matchesCategory =
        !clientPaged || tab === "All" || row.category === tab;
      const matchesSubcategory =
        !clientPaged ||
        !subcategoryFilter ||
        row.subcategory === subcategoryFilter;
      const matchesDistributor =
        !clientPaged ||
        !distributorFilter ||
        row.distributor === distributorFilter;
      const matchesSource =
        !clientPaged || !sourceFilter || row.source === sourceFilter;
      return (
        matchesQuery &&
        matchesCategory &&
        matchesSubcategory &&
        matchesDistributor &&
        matchesSource
      );
    });
  }, [
    clientPaged,
    distributorFilter,
    query,
    rows,
    sourceFilter,
    subcategoryFilter,
    tab,
  ]);

  const listWindow = usePagedList(
    filtered,
    `${query}|${tab}|${subcategoryFilter}|${distributorFilter}|${sourceFilter}|${pageSize}`,
  );
  const visibleRows = clientPaged ? listWindow.visible : remoteRows;
  const paginationPage = clientPaged ? listWindow.page : page;
  const paginationTotal = clientPaged ? listWindow.total : total;
  const paginationSize = clientPaged ? listWindow.pageSize : pageSize;
  const listReady = apiConfigured ? catalogReady && !loading : catalogReady;

  const filterKey = `${debouncedQuery}|${tab}|${subcategoryFilter}|${distributorFilter}|${sourceFilter}|${pageSize}`;
  const [activeFilterKey, setActiveFilterKey] = useState(filterKey);
  if (filterKey !== activeFilterKey) {
    setActiveFilterKey(filterKey);
    setPage(1);
  }

  useAbortableEffect(
    async (signal) => {
      if (!apiConfigured) {
        setLoading(false);
        return;
      }
      if (!catalogReady) return;
      setLoading(true);
      try {
        if (clientFiltersActive) {
          const listed = await itemsApi.list({ fresh: true });
          if (signal.aborted) return;
          const mapped = mapItems(listed);
          setClientRows(mapped);
          setRemoteRows(mapped);
          setTotal(mapped.length);
        } else {
          const result = await itemsApi.listPage({
            page,
            limit: pageSize,
            search: debouncedQuery || undefined,
            category: tab === "All" ? undefined : tab,
            categoryId: selectedCategoryId,
            subcategoryId: selectedSubcategoryId,
            distributorId: selectedDistributorId,
            sourceId: selectedSourceId,
            signal,
          });
          if (signal.aborted) return;
          setRemoteRows(mapItems(result.items));
          setTotal(result.total);
        }
      } catch (error) {
        if (signal.aborted) return;
        notifyApiError(error, "Failed to load items.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [
      apiConfigured,
      catalogReady,
      clientFiltersActive,
      debouncedQuery,
      mapItems,
      notifyApiError,
      page,
      pageSize,
      reloadKey,
      selectedCategoryId,
      selectedDistributorId,
      selectedSourceId,
      selectedSubcategoryId,
      tab,
    ],
  );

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

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(item: Item) {
    const requestId = ++editRequestRef.current;
    const latest = rows.find((row) => row.id === item.id) ?? item;
    setEditing(latest);
    setModalOpen(true);
    const pathId = recordRef(latest);
    if (!isApiConfigured() || !pathId) return;
    const sellingPrice = displaySalePrice(latest);
    void itemsApi
      .getById(pathId)
      .then((remote) => {
        if (requestId !== editRequestRef.current) return;
        const mapped = mapApiItemToItem(remote, 0, {
          categoriesById: new Map(
            categories
              .filter((entry) => entry.id && entry.name)
              .map((entry) => [entry.id as string, entry.name as string]),
          ),
          subcategoriesById: subcategoryNamesById(subcategoryRecords),
          distributorsById: new Map(
            distributors.flatMap((entry) =>
              entry.recordId ? [[entry.recordId, entry.name] as const] : [],
            ),
          ),
          sourcesById: new Map(
            sources.flatMap((entry) =>
              entry.recordId ? [[entry.recordId, entry.name] as const] : [],
            ),
          ),
          sellingPriceDollars: sellingPrice || undefined,
        });
        setEditing((current) =>
          current?.id === latest.id
            ? {
                ...mapped,
                id: current.id,
                sellingPrice: mapped.sellingPrice || current.sellingPrice,
                preorderInfo: mapped.preorderInfo || current.preorderInfo,
                merchandiseWeight:
                  mapped.merchandiseWeight || current.merchandiseWeight,
                caseWeightLbs: mapped.caseWeightLbs || current.caseWeightLbs,
              }
            : current,
        );
      })
      .catch((error) => {
        if (requestId !== editRequestRef.current) return;
        notifyApiError(error, "Failed to load item details.");
      });
  }

  function closeModal() {
    editRequestRef.current += 1;
    setModalOpen(false);
    setEditing(null);
  }

  const editingProduct = useMemo(() => {
    if (!editing) return null;
    return (
      products.find(
        (product) =>
          product.itemId === editing.id ||
          (editing.recordId != null && product.itemId === editing.recordId),
      ) ?? null
    );
  }, [editing, products]);

  function toggleItemInventoryLimit(enabled: boolean) {
    if (!editingProduct || !canToggleInventoryLimit) return;
    const target = editingProduct;
    setProducts((current) =>
      current.map((row) =>
        row.id === target.id
          ? { ...row, limitOrderQuantityToInventory: enabled }
          : row,
      ),
    );
    persistLimitOrderQuantityToInventory(enabled, target.id, target.recordId);
    const pathId = recordRef(target);
    if (isApiConfigured() && !pathId) {
      setProducts((current) =>
        current.map((row) =>
          row.id === target.id
            ? { ...row, limitOrderQuantityToInventory: !enabled }
            : row,
        ),
      );
      persistLimitOrderQuantityToInventory(
        !enabled,
        target.id,
        target.recordId,
      );
      notifyApiError(
        new Error("This product is not linked to a server record."),
        "Failed to update inventory limit.",
      );
      return;
    }
    if (isApiConfigured() && pathId) {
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
          setProducts((current) =>
            current.map((row) =>
              row.id === target.id
                ? { ...row, limitOrderQuantityToInventory: !enabled }
                : row,
            ),
          );
          persistLimitOrderQuantityToInventory(
            !enabled,
            target.id,
            target.recordId,
          );
          notifyApiError(error, "Failed to update inventory limit.");
        });
    }
  }

  async function handleDeleteItem() {
    if (!editing) return;
    const target = editing;
    const linkedProducts = products.filter(
      (product) =>
        product.itemId === target.id ||
        (target.recordId != null && product.itemId === target.recordId),
    );
    const linkedIds = new Set(linkedProducts.map((product) => product.id));

    if (isApiConfigured()) {
      const itemPathId = recordRef(target);
      if (!itemPathId) {
        notifyApiError(
          new Error("This item is not linked to a server record."),
          "Failed to delete item.",
        );
        return;
      }
      const removedProductIds = new Set<string>();
      try {
        // Products reference the item without cascade, so they go first.
        const results = await Promise.allSettled(
          linkedProducts.map(async (product) => {
            const productPathId = recordRef(product);
            if (productPathId) await productsApi.remove(productPathId);
            removedProductIds.add(product.id);
          }),
        );
        const failed = results.find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        if (failed) throw failed.reason;
        await itemsApi.remove(itemPathId);
      } catch (error) {
        if (removedProductIds.size > 0) {
          setProducts((current) =>
            current.filter((product) => !removedProductIds.has(product.id)),
          );
        }
        notifyApiError(error, "Failed to delete item.");
        return;
      }
    }

    setItems((current) => current.filter((row) => row.id !== target.id));
    if (linkedIds.size > 0) {
      setProducts((current) =>
        current.filter((product) => !linkedIds.has(product.id)),
      );
    }
    showSuccess("Item deleted.");
    closeModal();
    setReloadKey((current) => current + 1);
  }

  function publishSavedItem(saved: Item, previous: Item | null) {
    const classificationChanged =
      !previous ||
      previous.category !== saved.category ||
      previous.subcategory !== saved.subcategory;

    setItems((current) => {
      if (!previous) return upsertCreatedItem(current, saved);
      if (!classificationChanged) {
        return current.map((row) => (row.id === previous.id ? saved : row));
      }
      return placeSavedItemFirst(current, saved);
    });

    if (!classificationChanged) return;

    setProducts((current) => promoteLinkedProducts(current, saved));

    const nextCategory = saved.category.trim();
    if (
      nextCategory &&
      categoryNames.includes(nextCategory) &&
      tab !== "All" &&
      tab !== nextCategory
    ) {
      selectTab(nextCategory);
      return;
    }
    if (subcategoryFilter && subcategoryFilter !== saved.subcategory) {
      setSubcategoryFilter("");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Items"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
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
                ...distributorOptions.map((distributor) => ({
                  value: distributor,
                  label: distributor,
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
                ...sourceOptions.map((source) => ({
                  value: source,
                  label: source,
                })),
              ]}
            />

            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
              <ExportButton
                entityLabel="items"
                recordCount={paginationTotal}
                filtersActive={Boolean(
                  query.trim() ||
                  subcategoryFilter ||
                  distributorFilter ||
                  sourceFilter ||
                  tab !== "All",
                )}
                onExport={async (request: ExportRequest) => {
                  const sourceRows = apiConfigured
                    ? mapItems(await itemsApi.list({ fresh: true }))
                    : catalogRows;
                  const source =
                    request.scope === "all"
                      ? sourceRows
                      : sourceRows.filter((row) => {
                          const normalized = query.trim().toLowerCase();
                          const matchesQuery =
                            !normalized ||
                            row.name.toLowerCase().includes(normalized) ||
                            row.merchandisingName
                              .toLowerCase()
                              .includes(normalized);
                          const matchesCategory =
                            tab === "All" || row.category === tab;
                          const matchesSubcategory =
                            !subcategoryFilter ||
                            row.subcategory === subcategoryFilter;
                          const matchesDistributor =
                            !distributorFilter ||
                            row.distributor === distributorFilter;
                          const matchesSource =
                            !sourceFilter || row.source === sourceFilter;
                          return (
                            matchesQuery &&
                            matchesCategory &&
                            matchesSubcategory &&
                            matchesDistributor &&
                            matchesSource
                          );
                        });
                  const slug =
                    request.scope === "all"
                      ? "items-all"
                      : tab === "All"
                        ? "items"
                        : `items-${tab}`;
                  downloadItemsCsv(
                    source,
                    (item) => formatSalePrice(displaySalePrice(item)),
                    exportFilename(slug),
                  );
                }}
                className="w-full sm:w-auto"
              />
              {canCreate ? (
                <Button
                  variant="primary"
                  onClick={openCreate}
                  className="w-full sm:w-auto"
                >
                  <Plus size={14} />
                  Add Item
                </Button>
              ) : null}
            </div>
          </div>
        }
        below={
          <Tabs
            aria-label="Item categories"
            items={tabs.map((entry) => ({ id: entry, label: entry }))}
            value={tabs.includes(tab) ? tab : "All"}
            onChange={selectTab}
          />
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        {!listReady ? (
          <AppLoader variant="table" label="Loading items" />
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-2 overflow-auto md:hidden">
              {filtered.length === 0 ? (
                <EmptyStateBox
                  variant="solid"
                  className="rounded-[12px] px-4 py-10 text-[13px]"
                >
                  No items found
                </EmptyStateBox>
              ) : null}
              {visibleRows.map((row) => (
                <div
                  key={row.id}
                  className="rounded-[12px] border border-[#00000014] bg-white p-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <PhotoThumb item={row} />
                      <div className="min-w-0">
                        <IdPill>{row.id}</IdPill>
                        <div className={cn(BODY, "mt-2 font-semibold")}>
                          {row.name}
                        </div>
                        <div className="mt-1 text-[12px] text-[#6B6B6B]">
                          {row.category}
                          {row.subcategory ? ` · ${row.subcategory}` : ""}
                        </div>
                        <div className="mt-0.5 text-[13px] font-semibold text-[#111118]">
                          {formatSalePrice(displaySalePrice(row))}
                        </div>
                        <div className={cn(SECONDARY, "mt-0.5")}>
                          {getItemSaleUnit(row)}
                        </div>
                      </div>
                    </div>
                    {canOpenItem ? (
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className={EDIT_LINK}
                      >
                        Edit
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <ScrollTable fill minWidth={1200} className="hidden md:block">
              <div
                className={cn(
                  GRID,
                  TABLE_HEADER,
                  PINNED_HEADER,
                  "border-b border-[#00000014] px-4 py-2.5",
                )}
              >
                <div>Item ID</div>
                <div>Photo</div>
                <div>Name / Description</div>
                <div>Category</div>
                <div>Sub-Category</div>
                <div>Sale Price</div>
                <div className="min-w-0 truncate pl-[13px] text-[#111118]">
                  Source
                </div>
                <div className="min-w-0 truncate text-[#111118]">
                  Distributor
                </div>
                <div>Pre-order</div>
                <div aria-hidden />
              </div>

              {filtered.length === 0 ? (
                <div className="col-span-full">
                  <EmptyStateBox
                    variant="solid"
                    className="min-h-0 rounded-none border-0 px-4 py-10 text-[13px]"
                  >
                    No items found
                  </EmptyStateBox>
                </div>
              ) : null}

              {visibleRows.map((row, index) => {
                const isLast = index === visibleRows.length - 1;
                return (
                  <div
                    key={row.id}
                    className={cn(
                      GRID,
                      "px-4 py-3.5",
                      !isLast && "border-b border-[#00000014]",
                    )}
                  >
                    <IdPill>{row.id}</IdPill>
                    <PhotoThumb item={row} />
                    <div className="min-w-0">
                      <div className={cn(BODY, "truncate font-semibold")}>
                        {row.name}
                      </div>
                      <div className="mt-0.5">
                        <DescriptionHover description={row.description} />
                      </div>
                    </div>
                    <div className={cn(BODY, "min-w-0 truncate")}>
                      {row.category}
                    </div>
                    <div className={cn(BODY, "min-w-0 truncate")}>
                      {row.subcategory || "—"}
                    </div>
                    <div>
                      <div className={cn(BODY, "font-semibold")}>
                        {formatSalePrice(displaySalePrice(row))}
                      </div>
                      <div className={cn(SECONDARY, "mt-0.5")}>
                        {getItemSaleUnit(row)}
                      </div>
                    </div>
                    <SourceCell>{row.source || "—"}</SourceCell>
                    <div className={cn(BODY, "min-w-0 truncate")}>
                      {row.distributor || "—"}
                    </div>
                    <PreorderHover
                      description={row.preorderInfo}
                      label="Pre-order"
                    />
                    {canOpenItem ? (
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className={cn(EDIT_LINK, "justify-self-end")}
                        aria-label={`Edit ${row.name}`}
                      >
                        Edit
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </ScrollTable>
            <PaginationBar
              page={paginationPage}
              total={paginationTotal}
              pageSize={paginationSize}
              onPageChange={(nextPage) => {
                if (clientPaged) listWindow.setPage(nextPage);
                else setPage(nextPage);
              }}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
                listWindow.setPageSize(nextSize);
              }}
            />
          </>
        )}
      </div>

      <AddItemModal
        open={modalOpen}
        item={editing}
        onClose={closeModal}
        onDelete={canRemove ? handleDeleteItem : undefined}
        canEditDetails={!editing || canEdit}
        canEditPricing={!editing || canEditPricing}
        canSave={!editing || canEdit || canEditPricing}
        limitOrderQuantityToInventory={
          editingProduct?.limitOrderQuantityToInventory ?? false
        }
        canToggleInventoryLimit={
          Boolean(editingProduct) && canToggleInventoryLimit
        }
        inventoryLimitHint={
          editingProduct
            ? "When this is on, customers cannot order more units than are currently available in inventory."
            : "Add this item to Products For Sale to limit ordering to available inventory."
        }
        onToggleInventoryLimit={
          editingProduct ? toggleItemInventoryLimit : undefined
        }
        onSave={async (item) => {
          editRequestRef.current += 1;
          if (itemSaveLock.current) return;
          itemSaveLock.current = true;
          try {
            if (isApiConfigured()) {
              try {
                const categoryList =
                  categories.length > 0
                    ? categories
                    : await categoriesApi.list();
                const photoUrls = await resolveItemPhotoUrls(item.photos ?? []);
                const payload = toCreateItemPayload(
                  item,
                  subcategoryRecords,
                  photoUrls,
                  { distributors, sources },
                );
                const categoriesById = new Map(
                  categoryList
                    .filter((c) => c.id && c.name)
                    .map((c) => [c.id as string, c.name as string]),
                );
                const subcategoriesById =
                  subcategoryNamesById(subcategoryRecords);
                const distributorsById = new Map<string, string>();
                if (item.distributor) {
                  if (item.distributorId) {
                    distributorsById.set(item.distributorId, item.distributor);
                  }
                  distributorsById.set(payload.distributorId, item.distributor);
                }
                const sourcesById = new Map<string, string>();
                if (item.source) {
                  if (item.sourceId)
                    sourcesById.set(item.sourceId, item.source);
                  if (payload.sourceId) {
                    sourcesById.set(payload.sourceId, item.source);
                  }
                }

                const mapOpts = {
                  categoriesById,
                  distributorsById,
                  sourcesById,
                  subcategoriesById,
                  sellingPriceDollars: item.sellingPrice,
                };

                let savedItem: Item;
                if (editing) {
                  const itemPathId = recordRef(editing);
                  if (!itemPathId) {
                    throw new Error(
                      "This item is not linked to a server record. Reload the page and try again.",
                    );
                  }
                  const updated = await itemsApi.update(itemPathId, payload);
                  const mapped = mapApiItemToItem(updated, 0, mapOpts);
                  savedItem = {
                    ...item,
                    id: editing.id,
                    recordId: mapped.recordId ?? editing.recordId,
                    photos:
                      mapped.photos.length > 0 ? mapped.photos : item.photos,
                  };
                } else {
                  const created = await itemsApi.create(payload);
                  const mapped = mapApiItemToItem(created, 0, mapOpts);
                  savedItem = {
                    ...item,
                    id: mapped.id || item.id,
                    recordId: mapped.recordId,
                    photos:
                      mapped.photos.length > 0 ? mapped.photos : item.photos,
                  };
                }

                publishSavedItem(savedItem, editing);
                if (!editing) {
                  // The item now exists on the server; a retry after a failed
                  // follow-up call must update it instead of POSTing a duplicate.
                  setEditing(savedItem);
                }

                const itemRecordId = recordRef(savedItem);
                if (!itemRecordId) {
                  throw new Error(
                    "This item is not linked to a server record. Reload the page and try again.",
                  );
                }
                const product = await upsertItemSaleProduct(
                  savedItem,
                  itemRecordId,
                  products,
                );
                if (product) {
                  const classificationChanged =
                    !editing ||
                    editing.category !== savedItem.category ||
                    editing.subcategory !== savedItem.subcategory;
                  setProducts((current) => {
                    const existing = findByEntityRef(current, product.id);
                    const nextProduct: ProductForSale = existing
                      ? {
                          ...product,
                          id: existing.id,
                          recordId: product.recordId ?? existing.recordId,
                          sortOrder: existing.sortOrder,
                          category: savedItem.category,
                          subcategory: savedItem.subcategory,
                        }
                      : {
                          ...product,
                          category: savedItem.category,
                          subcategory: savedItem.subcategory,
                          sortOrder:
                            current.reduce(
                              (max, row) => Math.max(max, row.sortOrder),
                              0,
                            ) + 1,
                        };
                    if (!classificationChanged && existing) {
                      return current.map((row) =>
                        row.id === existing.id ? nextProduct : row,
                      );
                    }
                    return [
                      nextProduct,
                      ...current.filter(
                        (row) =>
                          row.id !== nextProduct.id &&
                          !(
                            nextProduct.recordId &&
                            row.recordId === nextProduct.recordId
                          ),
                      ),
                    ];
                  });
                }

                showSuccess(editing ? "Item updated." : "Item created.");
                closeModal();
                setReloadKey((current) => current + 1);
                return;
              } catch (error) {
                notifyApiError(error, "Failed to save item.");
                return;
              }
            }

            const offlineItem: Item = editing
              ? {
                  ...item,
                  id: editing.id,
                  sourceId: item.sourceId ?? editing.sourceId,
                  distributorId: item.distributorId ?? editing.distributorId,
                }
              : { ...item, id: nextItemId(rows) };
            publishSavedItem(offlineItem, editing);
            closeModal();
          } finally {
            itemSaveLock.current = false;
          }
        }}
      />
    </div>
  );
}
