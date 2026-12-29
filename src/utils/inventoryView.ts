import type { ApiInventory } from "@/lib/api/types";
import type { Item } from "@/types/item";
import { ITEM_CATEGORIES, ITEM_SUBCATEGORIES } from "@/types/item";
import { calendarDayPart, parseApiDate } from "@/utils/deliveryCalendar";
import { codeFrom, findByEntityRef, isUuid } from "@/utils/entityIds";
import {
  mergeInventoryEditReasons,
  readInventoryEditReasons,
  readStoredInventoryEditReasons,
  type InventoryEditReason,
} from "@/utils/inventoryEditReasons";
import { getItemUnitLabel } from "@/utils/items";

export type InventoryLot = {
  /** Inventory record id used for PATCH. */
  recordId: string;
  /** Catalog item UUID used for POST /inventory. */
  catalogItemId: string;
  orderId: string;
  distributor: string;
  source: string;
  deliveryDate: string;
  purchased: string;
  qty: number;
  unit: string;
  location: string;
  /** Address revealed when the location cell is hovered. */
  address: string;
  /** Quantity-edit history shown from the LIMIT / View Reason cell. */
  editReasons: InventoryEditReason[];
};

export type InventoryProduct = {
  id: string;
  name: string;
  distributor: string;
  unit: string;
  lots: InventoryLot[];
};

export type InventorySection = {
  id: string;
  /** Parent category, e.g. Protein. */
  category: string;
  /** Subcategory table title, e.g. Meat. */
  title: string;
  sourceLabel: "Farmer" | "Source";
  products: InventoryProduct[];
};

const CATEGORY_RANK = new Map<string, number>(
  ITEM_CATEGORIES.map((name, index) => [name, index]),
);

const SUBCATEGORY_PARENT = new Map<string, string>();
for (const [category, subs] of Object.entries(ITEM_SUBCATEGORIES)) {
  for (const sub of subs) {
    if (sub === "Other") continue;
    SUBCATEGORY_PARENT.set(sub, category);
  }
}

export function parentCategory(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "Uncategorized";
  if (CATEGORY_RANK.has(trimmed)) return trimmed;
  return SUBCATEGORY_PARENT.get(trimmed) ?? trimmed;
}

export function sourceColumnLabel(subcategory: string): "Farmer" | "Source" {
  return subcategory.trim().toLowerCase() === "poultry" ? "Farmer" : "Source";
}

export function formatInventoryDate(value?: string | null) {
  if (!value) return "—";
  // A calendar day (`YYYY-MM-DD` or midnight UTC) has no time of day: show it
  // on its own day, without the hour that `new Date()` would shift it to.
  const isCalendarDay = calendarDayPart(value) != null;
  const date = isCalendarDay ? parseApiDate(value) : new Date(value);
  if (!date || Number.isNaN(date.getTime())) return "—";
  const datePart = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (isCalendarDay) return datePart;
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${datePart}, ${hours}:${minutes}`;
}

export function formatPurchased(amount?: number) {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const rounded = Math.round(amount * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `$${text}`;
}

function readString(record: object, key: string) {
  const raw = record as Record<string, unknown>;
  const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const value = raw[key] ?? raw[snake];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function inventoryOrderLabel(row: ApiInventory) {
  const code =
    readString(row, "orderCode") ||
    codeFrom(row, ["inventoryCode", "orderCode", "code"]);
  if (code && !isUuid(code)) return code;
  const orderId = row.distributorOrderId?.trim();
  if (orderId && !isUuid(orderId)) return orderId;
  return "—";
}

function formatPurchasedField(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return formatPurchased(value);
  }
  if (typeof value !== "string") return "—";
  const text = value.trim();
  if (!text) return "—";
  if (text.startsWith("$")) return text;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return formatInventoryDate(text);
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return formatPurchased(numeric);
  return text;
}

export function findCatalogItem(
  items: Item[],
  ref: string | undefined,
  name?: string,
) {
  const byRef = findByEntityRef(items, ref);
  if (byRef) return byRef;
  const normalized = name?.trim().toLowerCase();
  if (!normalized) return undefined;
  return items.find((item) => {
    const merch = item.merchandisingName.trim().toLowerCase();
    const raw = item.name.trim().toLowerCase();
    return merch === normalized || raw === normalized;
  });
}

export function catalogItemUuid(item: Item | undefined, fallback?: string) {
  if (item?.recordId && isUuid(item.recordId)) return item.recordId;
  if (fallback && isUuid(fallback)) return fallback;
  return "";
}

function categoryRank(name: string) {
  if (name === "Uncategorized") return 10_000;
  return CATEGORY_RANK.get(name) ?? 1_000;
}

function subcategoryRank(category: string, subcategory: string) {
  const list = ITEM_SUBCATEGORIES[category] ?? [];
  const index = list.indexOf(subcategory);
  return index === -1 ? 1_000 : index;
}

function productIdFor(item: Item) {
  return item.recordId || item.id;
}

function lotFromRow(
  row: ApiInventory,
  item: Item | undefined,
  index: number,
  catalogItemId = catalogItemUuid(item, row.itemId),
): InventoryLot {
  const location = readString(row, "location") || "—";
  const address = readString(row, "address") || location;
  return {
    recordId: row.id?.trim() || `inv-${index}`,
    catalogItemId,
    orderId: inventoryOrderLabel(row),
    distributor:
      readString(row, "distributorName") || item?.distributor?.trim() || "—",
    source: readString(row, "sourceName") || item?.source?.trim() || "—",
    deliveryDate: formatInventoryDate(readString(row, "deliveryDate")),
    purchased: formatPurchasedField(row.purchased),
    qty: row.quantity ?? 0,
    unit:
      readString(row, "unit") ||
      readString(row, "buyingUnit") ||
      readString(row, "singleItemUnit") ||
      getItemUnitLabel(item) ||
      "—",
    location,
    address,
    editReasons: mergeInventoryEditReasons(
      readInventoryEditReasons(row),
      readStoredInventoryEditReasons(row.id?.trim() || `inv-${index}`),
    ),
  };
}

function sameCatalogIdentity(matches: Item[]) {
  const first = matches[0];
  if (!first) return false;
  const name = first.merchandisingName.trim() || first.name.trim();
  return matches.every((item) => {
    const itemName = item.merchandisingName.trim() || item.name.trim();
    return (
      itemName === name &&
      item.category === first.category &&
      item.subcategory === first.subcategory
    );
  });
}

/**
 * Lookups over the catalog built once per `buildInventorySections` call, so each
 * inventory row no longer scans every item. Results match `findCatalogItem` by ref
 * and the distributor / source / unit filter.
 */
function createCatalogMatcher(items: Item[]) {
  const byRef = new Map<string, Item>();
  for (const item of items) {
    // First item wins, like `items.find` in findByEntityRef.
    for (const key of [item.id, item.recordId]) {
      if (key && !byRef.has(key)) byRef.set(key, item);
    }
  }
  const normalized = items.map((item) => ({
    item,
    distributor: item.distributor.trim().toLowerCase(),
    source: item.source.trim().toLowerCase(),
    unit: item.singleItemUnit.trim().toLowerCase(),
  }));
  const filtered = new Map<string, Item[]>();

  return (row: ApiInventory): Item[] => {
    if (row.itemId) {
      const linked = byRef.get(row.itemId);
      if (linked) return [linked];
    }
    const distributor = row.distributorName?.trim().toLowerCase();
    const source = row.sourceName?.trim().toLowerCase();
    const unit = row.unit?.trim().toLowerCase();
    if (!distributor && !source && !unit) return [];
    const key = [distributor ?? "", source ?? "", unit ?? ""].join("\u0000");
    const cached = filtered.get(key);
    if (cached) return cached;
    const matches = normalized
      .filter((entry) => {
        if (distributor && entry.distributor !== distributor) return false;
        if (source && entry.source !== source) return false;
        if (unit && entry.unit !== unit) return false;
        return true;
      })
      .map((entry) => entry.item);
    filtered.set(key, matches);
    return matches;
  };
}

/**
 * Catalog items grouped the way the inventory screen is designed:
 * category heading, subcategory table, product row, then one lot per inventory record.
 * Items with no stock stay in the table so the empty state can show.
 */
export function buildInventorySections(
  items: Item[],
  rows: ApiInventory[],
  categoryOrder: string[] = [],
): InventorySection[] {
  const lotsByProduct = new Map<string, InventoryLot[]>();
  const productMeta = new Map<
    string,
    {
      name: string;
      category: string;
      subcategory: string;
      distributor: string;
      unit: string;
    }
  >();

  const catalogMatches = createCatalogMatcher(items);
  rows.forEach((row, index) => {
    const matches = catalogMatches(row);
    const grouped = sameCatalogIdentity(matches);
    const item = grouped ? matches[0] : undefined;
    const catalogItemId = catalogItemUuid(
      matches.length === 1 ? matches[0] : undefined,
      row.itemId,
    );
    const lot = lotFromRow(row, item, index, catalogItemId);
    const apiName = row.itemName?.trim();
    const name = apiName
      ? apiName
      : item
        ? item.merchandisingName?.trim() || item.name?.trim() || "N/A"
        : "N/A";
    // GET /inventory already groups by its own category and subcategory.
    const category =
      row.category?.trim() || parentCategory(item?.category || "");
    const subcategory =
      row.subcategory?.trim() ||
      item?.subcategory?.trim() ||
      (category === "Uncategorized" ? "Inventory" : category);
    const key =
      matches.length === 1 && item
        ? productIdFor(item)
        : `${category}::${subcategory}::${name}`;
    const list = lotsByProduct.get(key) ?? [];
    list.push(lot);
    lotsByProduct.set(key, list);
    if (!productMeta.has(key)) {
      productMeta.set(key, {
        name,
        category,
        subcategory,
        distributor: lot.distributor,
        unit: lot.unit,
      });
    }
  });

  const sections = new Map<string, InventorySection>();

  function ensureSection(category: string, title: string) {
    const id = `${category}::${title}`;
    const existing = sections.get(id);
    if (existing) return existing;
    const section: InventorySection = {
      id,
      category,
      title,
      sourceLabel: sourceColumnLabel(title),
      products: [],
    };
    sections.set(id, section);
    return section;
  }

  for (const [id, meta] of productMeta) {
    const section = ensureSection(meta.category, meta.subcategory);
    section.products.push({
      id,
      name: meta.name,
      distributor: meta.distributor,
      unit: meta.unit,
      lots: lotsByProduct.get(id) ?? [],
    });
  }

  const list = [...sections.values()];
  const rank = new Map(categoryOrder.map((name, index) => [name, index]));
  list.sort((a, b) => {
    const left = rank.get(a.category) ?? categoryRank(a.category);
    const right = rank.get(b.category) ?? categoryRank(b.category);
    const byCategory = left - right;
    if (byCategory !== 0) return byCategory;
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    const bySub =
      subcategoryRank(a.category, a.title) -
      subcategoryRank(b.category, b.title);
    if (bySub !== 0) return bySub;
    return a.title.localeCompare(b.title);
  });

  for (const section of list) {
    section.products.sort((a, b) => a.name.localeCompare(b.name));
  }

  return list;
}

/**
 * Items that have never been received are absent from GET /inventory.
 * They come from GET /items and stay on the screen as Empty.
 */
export function appendUnreceivedItems(
  sections: InventorySection[],
  items: Item[],
): InventorySection[] {
  const received = new Set<string>();
  for (const section of sections) {
    for (const product of section.products) {
      if (isUuid(product.id)) received.add(product.id);
      for (const lot of product.lots) {
        if (lot.catalogItemId) received.add(lot.catalogItemId);
      }
    }
  }

  const next = sections.map((section) => ({
    ...section,
    products: [...section.products],
  }));
  const sectionByKey = new Map<string, InventorySection>();
  for (const section of next) {
    const key = `${section.category}\u0000${section.title}`;
    if (!sectionByKey.has(key)) sectionByKey.set(key, section);
  }
  const touched = new Set<InventorySection>();

  for (const item of items) {
    const id = item.recordId && isUuid(item.recordId) ? item.recordId : "";
    if (!id || received.has(id)) continue;
    const category = item.category.trim() || "Uncategorized";
    const title = item.subcategory.trim() || category;
    const key = `${category}\u0000${title}`;
    let section = sectionByKey.get(key);
    if (!section) {
      section = {
        id: `${category}::${title}`,
        category,
        title,
        sourceLabel: sourceColumnLabel(title),
        products: [],
      };
      next.push(section);
      sectionByKey.set(key, section);
    }
    section.products.push({
      id,
      name: item.merchandisingName.trim() || item.name.trim() || "N/A",
      distributor: item.distributor.trim() || "—",
      unit: getItemUnitLabel(item) || "—",
      lots: [],
    });
    touched.add(section);
    received.add(id);
  }

  // Stable sort once per changed section: same order as sorting after each insert.
  for (const section of touched) {
    section.products.sort((left, right) => left.name.localeCompare(right.name));
  }

  return next;
}

export function groupInventorySections(sections: InventorySection[]) {
  const groups: Array<{ title: string; sections: InventorySection[] }> = [];
  for (const section of sections) {
    const current = groups.find((group) => group.title === section.category);
    if (current) current.sections.push(section);
    else groups.push({ title: section.category, sections: [section] });
  }
  return groups;
}
