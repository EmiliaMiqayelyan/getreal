import {
  apiPermissionNames,
  permissionsForRoleType,
  permissionsFromApiKeys,
} from "@/utils/rolePermissions";
import type {
  AdminCustomer,
  ManagedRole,
  RolePermissions,
  RoleUser,
} from "@/types/admin";
import type {
  Distributor,
  DistributorContact,
  DistributorDeliverySlot,
  DistributorDocument,
} from "@/types/distributor";
import type { CaseBy, Item, ItemPhoto, SourcePer } from "@/types/item";
import { pieceWeightOzFromLabel } from "@/types/item";
import type { ProductForSale } from "@/types/productForSale";
import type {
  NotificationTiming,
  PushNotification,
} from "@/types/notification";
import type { Source } from "@/types/source";
import { codeFrom, isUuid, preferModelId } from "@/utils/entityIds";
import {
  formatCityState,
  formatDeliveryLabel,
  formatFullAddress,
  formatPhoneValue,
  locationFromAddress,
  parseAddressParts,
  WEEK_DAYS,
} from "@/utils/format";
import { resolveLimitOrderQuantityToInventory } from "@/utils/inventoryOrderLimit";
import { getItemSaleUnit } from "@/utils/items";

import type {
  ApiCategory,
  ApiDeliverySchedule,
  ApiDistributor,
  ApiDistributorDocument,
  ApiItem,
  ApiNotificationRule,
  ApiOrder,
  ApiProduct,
  ApiRole,
  ApiSource,
  ApiSubcategory,
  ApiUser,
  CatalogSubcategory,
} from "./types";
import { normalizeNamedList } from "./normalize";

export type { CatalogSubcategory };

/** Role name exactly as the API sends it. */
export function formatApiRoleName(roleName: string | null | undefined): string {
  return roleName?.trim() || "Manager";
}

/** Name written to the API. Keeps the stored name when the label was not edited. */
export function roleWriteName(role: {
  name: string;
  apiName?: string;
}): string {
  const display = role.name.trim();
  if (role.apiName && formatApiRoleName(role.apiName) === display) {
    return role.apiName;
  }
  return display || role.apiName || "New Role Name";
}

function permissionsFromApiRole(
  role: ApiRole,
  displayName: string,
): RolePermissions {
  return permissionsFromApiKeys(
    role.permissions,
    permissionsForRoleType(displayName),
  );
}

export function mapApiUserToRoleUser(user: ApiUser, index: number): RoleUser {
  const type = formatApiRoleName(user.role);

  const roleCode = codeFrom(user, ["roleCode"]);

  return {
    id: preferModelId(
      user,
      ["userCode"],
      user.id ?? `U${String(index + 1).padStart(3, "0")}`,
    ),
    recordId: isUuid(user.id) ? user.id : undefined,
    roleCode,
    roleId: user.roleId,
    name: user.name ?? user.email ?? "User",
    email: user.email ?? "",
    phone: user.phoneNumber ?? user.phone ?? "",
    type,
    password: "",
    permissions: permissionsForRoleType(type),
    personalPermissions: Array.isArray(user.personalPermissions)
      ? apiPermissionNames(user.personalPermissions)
      : undefined,
  };
}

export function mapRoleUserTypeToApiRole(type: string): string {
  const t = type.toLowerCase();
  if (t.includes("super") || t.includes("admin")) return "admin";
  if (t.includes("warehouse")) return "warehouse";
  if (t.includes("driver")) return "driver";
  if (t.includes("distributor")) return "distributor";
  if (t.includes("customer")) return "customer";
  if (t.includes("manager")) return "manager";
  return t.trim() || "admin";
}

export function mapApiRoleToManagedRole(
  role: ApiRole,
  index: number,
): ManagedRole {
  const roleCode = codeFrom(role, ["roleCode"]);
  const recordId = isUuid(role.id)
    ? role.id
    : isUuid(role.roleId)
      ? role.roleId
      : undefined;
  const apiName = (role.roleName ?? role.name ?? "").trim();
  const name = formatApiRoleName(apiName || undefined);

  return {
    id: roleCode ?? role.roleId ?? role.id ?? `role-${index}`,
    roleCode,
    recordId,
    name,
    apiName: apiName || name,
    apiPermissions: apiPermissionNames(role.permissions),
    permissions: permissionsFromApiRole(role, name),
  };
}

/** Roles list row → table user. `roleId` is shared, so the row id is the user. */
export function mapApiRoleAssignmentToRoleUser(
  role: ApiRole,
  index: number,
): RoleUser {
  const member = role.user ?? {};
  const type = formatApiRoleName(role.roleName ?? role.name);
  const email = member.email?.trim() ?? "";
  const userCode = codeFrom(member, ["userCode"]);
  const id =
    userCode ||
    member.id?.trim() ||
    member.userId?.trim() ||
    email ||
    `role-user-${index + 1}`;

  const userRecordId = isUuid(member.userId)
    ? member.userId
    : isUuid(member.id)
      ? member.id
      : undefined;

  return {
    id,
    recordId: userRecordId,
    roleCode: codeFrom(role, ["roleCode"]),
    roleId: role.roleId ?? role.id,
    name: member.name?.trim() || email || "User",
    email,
    phone: member.phoneNumber?.trim() || member.phone?.trim() || "",
    type,
    password: "",
    permissions: permissionsFromApiRole(role, type),
  };
}

export function mapApiRolesToRoleUsers(roles: ApiRole[]): RoleUser[] {
  const seen = new Map<string, number>();
  return roles.map((role, index) => {
    const user = mapApiRoleAssignmentToRoleUser(role, index);
    const count = (seen.get(user.id) ?? 0) + 1;
    seen.set(user.id, count);
    if (count === 1) return user;
    return { ...user, id: `${user.id}#${count}` };
  });
}

function managedRoleDedupeKey(role: ApiRole, mapped: ManagedRole): string {
  if (mapped.recordId) return mapped.recordId;
  if (isUuid(role.id)) return role.id!;
  if (isUuid(role.roleId)) return role.roleId!;
  return mapped.id;
}

/** One template per role. The list repeats a role once for every assigned user. */
export function uniqueManagedRoles(roles: ApiRole[]): ManagedRole[] {
  const seen = new Set<string>();
  const result: ManagedRole[] = [];
  roles.forEach((role, index) => {
    const mapped = mapApiRoleToManagedRole(role, index);
    const key = managedRoleDedupeKey(role, mapped);
    if (seen.has(key)) return;
    seen.add(key);
    result.push(mapped);
  });
  return result;
}

function isoDateOnly(value: string | null | undefined): string {
  const match = value?.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? "";
}

/** Weekday name at noon local time, so a date-only value does not shift a day. */
function weekdayName(value: string | null | undefined): string {
  const day = isoDateOnly(value);
  if (!day) return "";
  const date = new Date(`${day}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { weekday: "long" });
}

function finiteNumber(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function mapApiUserToAdminCustomer(
  user: ApiUser,
  index: number,
): AdminCustomer {
  const firstName =
    user.firstName?.trim() ||
    (user.name ?? user.email ?? "").trim().split(/\s+/)[0] ||
    "N/A";
  const lastName =
    user.lastName?.trim() ||
    (user.name ?? "").trim().split(/\s+/).slice(1).join(" ");

  const city = user.city?.trim() ?? "";
  const state = user.state?.trim() ?? "";
  const shortLocation = [city, state].filter(Boolean).join(", ");
  const fullAddress = [user.address, user.aptUnit, city, state, user.zipCode]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");

  return {
    id: preferModelId(
      user,
      ["customerCode"],
      user.id ?? `C${String(index + 1).padStart(3, "0")}`,
    ),
    recordId: isUuid(user.id) ? user.id : undefined,
    firstName,
    lastName,
    email: user.email ?? "",
    phone: user.phoneNumber ?? user.phone ?? "",
    street: user.address?.trim() || undefined,
    apt: user.aptUnit?.trim() || undefined,
    city: city || undefined,
    state: state || undefined,
    shortLocation,
    fullAddress,
    orderQuantity: finiteNumber(user.orderCount),
    lastOrderedDate: isoDateOnly(user.lastOrderDate),
    lifetimeTotal: centsToDollars(user.totalAmount ?? undefined),
    bottleCredit: centsToDollars(
      user.bottleCreditCents ?? user.bottle_credit_cents ?? undefined,
    ),
    blocked: Boolean(user.isBlocked),
    subscribed: Boolean(user.isSubscribed),
    customerTag:
      user.status === "vip"
        ? "VIP"
        : user.status === "regular"
          ? "Regular"
          : "",
    deliveryDay:
      user.deliveryDay?.trim() ||
      weekdayName(user.nextDeliveryDate || user.deliveryDate),
    deliveryDayOverride: user.deliveryDayOverride?.trim() || undefined,
    zip: user.zipCode ?? undefined,
    secondStreet: user.secondAddress?.trim() || undefined,
    secondApt: user.secondAptUnit?.trim() || undefined,
    secondCity: user.secondCity?.trim() || undefined,
    secondState: user.secondState?.trim() || undefined,
    secondZip: user.secondZipCode?.trim() || undefined,
    secondDeliveryDay: user.secondDeliveryDay?.trim() || undefined,
    secondDeliveryDayOverride:
      user.secondDeliveryDayOverride?.trim() || undefined,
    // The server sends these keys (null when empty) only once it stores them.
    supportsSecondAddress: "secondAddress" in user || "secondZipCode" in user,
    supportsDeliveryDayOverride: "deliveryDayOverride" in user,
    orders: [],
  };
}

function centsToDollars(cents: number | undefined): number {
  if (cents == null || !Number.isFinite(cents)) return 0;
  return cents / 100;
}

export { centsToDollars };

function photoUrlFromApi(photo: unknown): string {
  if (typeof photo === "string") return photo.trim();
  if (!photo || typeof photo !== "object") return "";
  const url = (photo as { url?: unknown }).url;
  return typeof url === "string" ? url.trim() : "";
}

function photoIsPrimary(photo: unknown): boolean {
  if (!photo || typeof photo !== "object") return false;
  return Boolean((photo as { isPrimary?: unknown }).isPrimary);
}

function mapApiItemPhotos(
  photos: ApiItem["photos"],
  itemKey: string,
): ItemPhoto[] {
  if (!Array.isArray(photos)) return [];

  const mapped: ItemPhoto[] = photos.flatMap((photo, photoIndex) => {
    const url = photoUrlFromApi(photo);
    if (!url) return [];
    return [
      {
        id: `api-photo-${itemKey}-${photoIndex}`,
        url,
        name: url.split("/").pop() || `Photo ${photoIndex + 1}`,
        isPrimary: photoIsPrimary(photo),
      },
    ];
  });

  if (mapped.length === 0) return [];

  const primaryIndex = mapped.findIndex((photo) => photo.isPrimary);
  const selected = primaryIndex === -1 ? 0 : primaryIndex;
  if (selected > 0) {
    const [primary] = mapped.splice(selected, 1);
    mapped.unshift(primary);
  }

  return mapped.map((photo, index) => ({
    ...photo,
    isPrimary: index === 0,
  }));
}

function sourcePerFromBuyingUnit(
  buyingUnit: string | null | undefined,
): SourcePer {
  const normalized = buyingUnit?.trim().toLowerCase() ?? "";
  if (normalized === "unit" || normalized === "lb" || normalized === "lbs") {
    return "Unit";
  }
  return "Case";
}

/** Case type is stored in buyingUnit. Older rows only say "Case". */
function caseByFromBuyingUnit(buyingUnit: string | null | undefined): CaseBy {
  const normalized = buyingUnit?.trim().toLowerCase() ?? "";
  if (normalized.startsWith("lb")) return "Lbs / case";
  return "Units / case";
}

/** Category and subcategory fields may be a name, an id, or `{ name }`. */
export function readApiLabel(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const record = value as Record<string, unknown>;
  const nested = record.name ?? record.label ?? record.title;
  if (typeof nested === "string") return nested.trim();
  if (typeof nested === "number" && Number.isFinite(nested))
    return String(nested);
  return "";
}

function lookupLabel(
  map: Map<string, string> | undefined,
  id: string | number | null | undefined,
): string {
  if (id == null || id === "" || !map) return "";
  return readApiLabel(map.get(String(id)));
}

export function mapApiItemToItem(
  item: ApiItem,
  index: number,
  options: {
    categoriesById?: Map<string, string>;
    distributorsById?: Map<string, string>;
    sourcesById?: Map<string, string>;
    subcategoriesById?: Map<string, string>;
    /** Selling price in dollars from the linked product, when known. */
    sellingPriceDollars?: number;
  } = {},
): Item {
  const categoryName =
    lookupLabel(options.categoriesById, item.categoryId) ||
    readApiLabel(item.category);
  const subcategoryName =
    lookupLabel(options.subcategoriesById, item.subcategoryId) ||
    readApiLabel(item.subcategory);
  const distributorName =
    (item.distributorId && options.distributorsById?.get(item.distributorId)) ||
    "";
  const sourceName =
    (item.sourceId && options.sourcesById?.get(item.sourceId)) || "";

  const recordId = item.id;
  const itemKey = recordId ?? item.itemCode ?? String(index);
  const photos = mapApiItemPhotos(item.photos, itemKey);
  const sourcePer = sourcePerFromBuyingUnit(item.buyingUnit);
  const caseBy =
    sourcePer === "Case" ? caseByFromBuyingUnit(item.buyingUnit) : "";
  const singleItemUnit =
    item.singleItemUnit?.trim() || (sourcePer === "Unit" ? "Each" : "");
  const pieceWeightOz =
    sourcePer === "Unit" ? pieceWeightOzFromLabel(singleItemUnit) : 0;
  const merchandiseWeightRecord = item as ApiItem & {
    merchandise_weight?: string | null;
  };
  const merchandiseWeightRaw = (
    merchandiseWeightRecord.merchandiseWeight ??
    merchandiseWeightRecord.merchandise_weight ??
    ""
  ).trim();
  const merchandiseWeight = merchandiseWeightRaw;
  const contents = Math.max(1, item.contents ?? 1);
  const buyingPrice = centsToDollars(item.buyingPrice);
  const caseWeightRaw = item.totalCaseWeight ?? item.total_case_weight;
  const caseWeightParsed =
    typeof caseWeightRaw === "number"
      ? caseWeightRaw
      : typeof caseWeightRaw === "string" && caseWeightRaw.trim()
        ? Number(caseWeightRaw)
        : 0;
  const caseWeightLbs =
    Number.isFinite(caseWeightParsed) && caseWeightParsed > 0
      ? caseWeightParsed
      : 0;

  return {
    id: preferModelId(item, ["itemCode"], recordId ?? `API-ITEM-${index + 1}`),
    recordId,
    name: item.name?.trim() || "N/A",
    merchandisingName: item.merchandisingName?.trim() || "",
    description: item.description ?? "",
    preorderInfo: (item.preOrderInformation ?? item.preorderInfo ?? "").trim(),
    category: categoryName,
    subcategory: subcategoryName,
    subcategoryId: item.subcategoryId ?? undefined,
    distributor: distributorName,
    distributorId: item.distributorId,
    source: sourceName,
    sourceId: item.sourceId ?? undefined,
    sourcePer,
    caseBy,
    pieceWeightOz,
    merchandiseWeight,
    caseWeightLbs,
    buyingPrice,
    contents: sourcePer === "Unit" ? 1 : contents,
    singleItemUnit,
    sellingPrice: options.sellingPriceDollars ?? 0,
    photos,
  };
}

/** @deprecated Prefer mapApiProductToProductForSale - kept for older call sites. */
export function mapApiProductToItem(product: ApiProduct, index: number): Item {
  const name = product.merchandisingName ?? product.name ?? "Product";
  const priceCents = product.sellingPrice ?? product.price ?? 0;
  const sellingPrice = centsToDollars(priceCents);
  const recordId = product.itemId ?? product.id;

  return {
    id: preferModelId(product, ["productId"], recordId ?? `API-${index + 1}`),
    recordId,
    name,
    merchandisingName: name,
    description: product.description ?? "",
    preorderInfo: "",
    category: readApiLabel(product.categoryNames?.[0]),
    subcategory: readApiLabel(product.categoryNames?.[1]),
    distributor: "",
    source: "",
    sourcePer: "Case",
    caseBy: "Units / case",
    pieceWeightOz: 0,
    merchandiseWeight: "",
    caseWeightLbs: 0,
    buyingPrice: sellingPrice,
    contents: 1,
    singleItemUnit: "Each",
    sellingPrice,
    photos: [],
  };
}

export function mapApiProductToProductForSale(
  product: ApiProduct,
  index: number,
  catalogItems: Item[] = [],
): ProductForSale {
  const linked = catalogItems.find(
    (item) => item.recordId === product.itemId || item.id === product.itemId,
  );
  const name = product.merchandisingName ?? product.name ?? "Product";
  const priceCents = product.sellingPrice ?? product.price ?? 0;
  const recordId = product.id;
  const id = preferModelId(
    product,
    ["productId"],
    recordId ?? `API-PFS-${index + 1}`,
  );

  return {
    id,
    recordId,
    itemId:
      (product.itemId && isUuid(product.itemId) ? product.itemId : undefined) ??
      linked?.recordId ??
      product.itemId ??
      "",
    sortOrder: product.position ?? index,
    live: Boolean(product.isLive),
    limitOrderQuantityToInventory: resolveLimitOrderQuantityToInventory(
      product,
      id,
      recordId,
      product.productId,
    ),
    merchandisingName: name,
    category: linked?.category || readApiLabel(product.categoryNames?.[0]),
    subcategory:
      linked?.subcategory || readApiLabel(product.categoryNames?.[1]),
    source: linked?.source ?? "",
    sourceId: linked?.sourceId,
    distributor: linked?.distributor ?? "",
    distributorId: linked?.distributorId,
    salesPrice: centsToDollars(priceCents),
    unitOfSales: linked ? getItemSaleUnit(linked) : "Each",
    photos: linked?.photos ?? [],
    description: product.description ?? linked?.description ?? "",
  };
}

export function scheduleToDeliveryDays(
  schedule: ApiDeliverySchedule | null | undefined,
): DistributorDeliverySlot[] {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) {
    return [];
  }
  const slots: DistributorDeliverySlot[] = [];
  for (const day of WEEK_DAYS) {
    const time = schedule[day];
    if (typeof time === "string" && time.trim()) {
      slots.push({ day, time: time.trim() });
    }
  }
  // Include any unexpected keys (backend may use full day names later).
  for (const [day, time] of Object.entries(schedule)) {
    if (WEEK_DAYS.includes(day as (typeof WEEK_DAYS)[number])) continue;
    if (typeof time === "string" && time.trim()) {
      slots.push({ day, time: time.trim() });
    }
  }
  return slots;
}

export function mapApiDocuments(
  documents: ApiDistributorDocument[] | null | undefined,
  distributorKey: string,
): DistributorDocument[] {
  if (!Array.isArray(documents)) return [];
  return documents
    .map((doc, docIndex) => {
      const url = typeof doc?.url === "string" ? doc.url : undefined;
      const name =
        (typeof doc?.name === "string" && doc.name.trim()) ||
        `Document ${docIndex + 1}`;
      return {
        id:
          (typeof doc?.id === "string" && doc.id) ||
          `api-doc-${distributorKey}-${docIndex}`,
        name,
        size: (typeof doc?.size === "string" && doc.size) || "",
        url,
      };
    })
    .filter((doc) => Boolean(doc.url));
}

const STATE_CODE = /^[A-Za-z]{2}$/;

function distributorAddressFields(distributor: {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
}) {
  const raw = distributor.address?.trim() ?? "";
  const city = distributor.city?.trim() ?? "";
  const state = distributor.state?.trim() ?? "";
  const zip = distributor.zipCode?.trim() ?? "";

  if (!city && !state && !zip) return parseAddressParts(raw);

  // Older saves stored the state code in `city` and left the city name in `address`.
  if (STATE_CODE.test(city) && !state && raw.includes(",")) {
    return parseAddressParts([raw, city, zip].filter(Boolean).join(", "));
  }

  if (
    raw &&
    ((city && raw.toLowerCase().includes(city.toLowerCase())) ||
      (zip && raw.includes(zip)))
  ) {
    const parsed = parseAddressParts(raw);
    return {
      street: parsed.street,
      apt: parsed.apt,
      city: city || parsed.city,
      state: state || parsed.state,
      zip: zip || parsed.zip,
    };
  }

  const comma = raw.indexOf(",");
  if (comma >= 0) {
    return {
      street: raw.slice(0, comma).trim(),
      apt: raw.slice(comma + 1).trim(),
      city,
      state,
      zip,
    };
  }

  return { street: raw, apt: "", city, state, zip };
}

export function mapApiDistributorToDistributor(
  distributor: ApiDistributor,
  index: number,
): Distributor {
  const contacts: DistributorContact[] = (distributor.contacts ?? []).map(
    (contact, contactIndex) => ({
      id: `api-contact-${distributor.id ?? index}-${contactIndex}`,
      firstName: contact.firstName ?? "",
      lastName: contact.lastName ?? "",
      phone: formatPhoneValue(contact.phone ?? ""),
      email: contact.email ?? "",
      title: contact.title ?? "",
      primary: contactIndex === 0,
    }),
  );

  const addressFields = distributorAddressFields(distributor);
  const fullAddress = formatFullAddress(addressFields);
  const location =
    formatCityState(addressFields.city, addressFields.state) ||
    (fullAddress ? locationFromAddress(fullAddress) : "");

  const primary = contacts[0];
  const recordId = distributor.id;
  const distributorKey =
    recordId ?? distributor.distributorCode ?? String(index);
  const deliveryDays = scheduleToDeliveryDays(distributor.deliverySchedule);
  const deliveryLabel = formatDeliveryLabel(deliveryDays);
  const documents = mapApiDocuments(distributor.documents, distributorKey);

  return {
    id: preferModelId(
      distributor,
      ["distributorCode"],
      recordId ?? `DIS-API-${index + 1}`,
    ),
    recordId,
    name: distributor.name ?? "Distributor",
    paymentTerms: distributor.paymentTerms ?? "",
    contact: primary ? `${primary.firstName} ${primary.lastName}`.trim() : "",
    phone: primary?.phone ?? "",
    location,
    fullAddress,
    street: addressFields.street,
    apt: addressFields.apt,
    city: addressFields.city,
    state: addressFields.state,
    zip: addressFields.zip,
    delivery: [deliveryLabel.days, deliveryLabel.time]
      .filter(Boolean)
      .join(" "),
    deliveryDays,
    documents,
    notes: distributor.notes ?? "",
    contacts,
    categories: [],
    items: 0,
    docs: documents.length ? String(documents.length) : null,
    products: [],
  };
}

export function mapApiSourceToSource(
  source: ApiSource,
  index: number,
  distributorsById: Map<string, string> = new Map(),
): Source {
  const addressFields = distributorAddressFields(source);
  const fullAddress = formatFullAddress(addressFields);
  const location =
    formatCityState(addressFields.city, addressFields.state) ||
    (fullAddress ? locationFromAddress(fullAddress) : "");

  const recordId = source.id;

  return {
    id: preferModelId(
      source,
      ["sourceCode"],
      recordId ?? `SRC-API-${index + 1}`,
    ),
    recordId,
    name: source.name ?? "Source",
    location,
    fullAddress,
    street: addressFields.street,
    apt: addressFields.apt,
    city: addressFields.city,
    state: addressFields.state,
    zip: addressFields.zip,
    distributor:
      (source.distributorId && distributorsById.get(source.distributorId)) ||
      "",
    distributorId: source.distributorId,
    description: source.description ?? "",
    logoUrl: source.logoUrl ?? null,
  };
}

export function dollarsToCents(value: number): number {
  return Math.max(0, Math.round(value * 100));
}

export function findCategoryIdByName(
  categories: ApiCategory[],
  name: string,
): string | undefined {
  const normalized = name.trim().toLowerCase();
  const match = categories.find(
    (category) => category.name?.toLowerCase() === normalized,
  );
  if (!match?.id || !isUuid(match.id)) return undefined;
  return match.id;
}

export function findSubcategoryIdByName(
  subcategories: Array<
    Pick<CatalogSubcategory, "id" | "name" | "category" | "recordId">
  >,
  category: string,
  name: string,
): string | undefined {
  const categoryKey = category.trim().toLowerCase();
  const nameKey = name.trim().toLowerCase();
  if (!categoryKey || !nameKey) return undefined;
  const match = subcategories.find(
    (entry) =>
      entry.category.trim().toLowerCase() === categoryKey &&
      entry.name.trim().toLowerCase() === nameKey,
  );
  if (!match) return undefined;
  if (match.recordId && isUuid(match.recordId)) return match.recordId;
  if (match.id && isUuid(match.id)) return match.id;
  return undefined;
}

export function mapApiSubcategoryToCatalog(
  subcategory: ApiSubcategory,
  categoriesById: Map<string, string> = new Map(),
): CatalogSubcategory | null {
  const name = readApiLabel(subcategory.name);
  if (!name) return null;

  const nestedCategory =
    subcategory.category && typeof subcategory.category === "object"
      ? subcategory.category
      : null;
  const categoryId = subcategory.categoryId ?? nestedCategory?.id ?? undefined;
  const categoryName =
    (typeof subcategory.category === "string"
      ? subcategory.category.trim()
      : readApiLabel(nestedCategory?.name)) ||
    (categoryId ? readApiLabel(categoriesById.get(String(categoryId))) : "") ||
    "";

  if (!categoryName) return null;

  return {
    id: preferModelId(subcategory, ["subcategoryCode"], subcategory.id ?? name),
    recordId: isUuid(subcategory.id) ? subcategory.id : undefined,
    name,
    category: categoryName,
    categoryId: categoryId && isUuid(categoryId) ? categoryId : undefined,
    position: readPosition(subcategory.position),
  };
}

function readPosition(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Public order code shown in lists. Prefers orderCode over the UUID. */
export function orderModelId(
  order: { id?: string; orderCode?: string; code?: string },
  fallback: string,
): string {
  return preferModelId(order, ["orderCode", "code"], order.id ?? fallback);
}

/** Database id for order routes that look the row up by UUID. */
export function orderRecordId(order: { id?: string }): string | undefined {
  const id = order.id?.trim();
  return id && isUuid(id) ? id : undefined;
}

/**
 * Customer display name for a standard order. `users` also lists the packer
 * and other linked staff, so prefer `customer`, then the user with that role.
 */
export function orderCustomerName(order: ApiOrder): string {
  const customer = order.customer;
  const fromCustomer =
    customer?.name?.trim() ||
    [customer?.firstName, customer?.lastName].filter(Boolean).join(" ").trim();
  if (fromCustomer) return fromCustomer;
  const users = Array.isArray(order.users)
    ? order.users
    : order.users
      ? [order.users]
      : [];
  const linked =
    users.find((user) => user.role?.trim().toLowerCase() === "customer") ??
    (users.length === 1 ? users[0] : undefined);
  return (
    linked?.name?.trim() ||
    [linked?.firstName, linked?.lastName].filter(Boolean).join(" ").trim() ||
    "N/A"
  );
}

export function normalizeUsersList(payload: unknown): ApiUser[] {
  return normalizeNamedList<ApiUser>(payload, [
    "users",
    "items",
    "data",
    "results",
  ]);
}

export function normalizeProductsList(payload: unknown): ApiProduct[] {
  return normalizeNamedList<ApiProduct>(payload, [
    "products",
    "items",
    "data",
    "results",
  ]);
}

export function normalizeRolesList(payload: unknown): ApiRole[] {
  return normalizeNamedList<ApiRole>(payload, [
    "roles",
    "items",
    "data",
    "results",
  ]);
}

export function normalizeOrdersList(payload: unknown): ApiOrder[] {
  return normalizeNamedList<ApiOrder>(payload, [
    "orders",
    "items",
    "data",
    "results",
  ]);
}

function readScheduleDelay(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function ruleText(rule: ApiNotificationRule, key: string): string {
  const record = rule as Record<string, unknown>;
  const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const value = record[key] ?? record[snake];
  return typeof value === "string" ? value.trim() : "";
}

function readTiming(rule: ApiNotificationRule): NotificationTiming {
  const timing = ruleText(rule, "timing").toLowerCase();
  if (timing === "before" || timing === "after") return timing;
  return "";
}

function readScheduledFor(rule: ApiNotificationRule): string | null {
  const value = rule.scheduledFor;
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function readIsoTimestamp(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value.trim());
    return Number.isNaN(parsed.getTime()) ? null : value.trim();
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return null;
}

/** Read the live `lastSentAt` timestamp from a notification rule payload. */
function readLastSentAt(rule: ApiNotificationRule): string | null {
  const record = rule as ApiNotificationRule & Record<string, unknown>;
  for (const key of [
    "lastSentAt",
    "last_sent_at",
    "sentAt",
    "sent_at",
  ] as const) {
    const direct = readIsoTimestamp(record[key]);
    if (direct) return direct;
  }

  const nested =
    record.scheduledNotification ??
    record.scheduled_notification ??
    record.linkedScheduledNotification;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const schedule = nested as Record<string, unknown>;
    const nestedSent =
      readIsoTimestamp(schedule.lastSentAt) ||
      readIsoTimestamp(schedule.last_sent_at) ||
      readIsoTimestamp(schedule.sentAt) ||
      readIsoTimestamp(schedule.sent_at);
    if (nestedSent) return nestedSent;
    if (schedule.isSent === true || rule.isSent === true) {
      const updated =
        readIsoTimestamp(schedule.updatedAt) ||
        readIsoTimestamp(schedule.updated_at);
      if (updated) return updated;
    }
  }

  return null;
}

function readRuleFlag(rule: ApiNotificationRule, key: string): boolean {
  const record = rule as Record<string, unknown>;
  const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const value = record[key] ?? record[snake];
  return value === true || value === "true" || value === 1 || value === "1";
}

function readCategory(rule: ApiNotificationRule): PushNotification["category"] {
  const value = ruleText(rule, "category");
  switch (value) {
    case "orderUpdates":
    case "deliveryReminders":
    case "subscriptionAlerts":
    case "promotions":
    case "system":
      return value;
    default:
      return "";
  }
}

function readWeekday(rule: ApiNotificationRule): number | null {
  const raw = rule.weekday ?? rule.dayOfWeek;
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= 0 &&
    raw <= 6
  ) {
    return raw;
  }
  if (typeof raw === "string" && raw.trim() !== "") {
    const asNum = Number(raw);
    if (Number.isInteger(asNum) && asNum >= 0 && asNum <= 6) return asNum;
    const names = [
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
    ];
    const idx = names.indexOf(raw.trim().toLowerCase());
    if (idx >= 0) return idx;
  }
  return null;
}

function scheduleAction(rule: ApiNotificationRule): string {
  return (rule.action ?? rule.actionEndpoint ?? "").trim().toLowerCase();
}

function isScheduleBroadcastAction(rule: ApiNotificationRule): boolean {
  return scheduleAction(rule).includes("scheduled-notifications");
}

function isWeeklyRule(rule: ApiNotificationRule): boolean {
  const mode = ruleText(rule, "mode").toLowerCase();
  if (mode === "weekly") return true;
  if (
    mode === "one_time" ||
    mode === "scheduled" ||
    mode === "datetime" ||
    mode === "repeatable" ||
    mode === "trigger"
  ) {
    return false;
  }
  if (ruleText(rule, "trigger").toLowerCase().includes("weekly scheduled")) {
    return true;
  }
  // Weekly schedules are repeatable scheduled broadcasts with a weekday.
  if (
    rule.isRepeatable === true &&
    isScheduleBroadcastAction(rule) &&
    readWeekday(rule) !== null
  ) {
    return true;
  }
  return readWeekday(rule) !== null && isScheduleBroadcastAction(rule);
}

/**
 * One-time = admin Schedule · One Time broadcast.
 * Event-trigger rules must stay trigger-based even when a per-event
 * scheduled queue leaked `scheduledFor` / `isRepeatable: false`.
 */
function isOneTimeRule(rule: ApiNotificationRule): boolean {
  if (isWeeklyRule(rule)) return false;
  const trigger = ruleText(rule, "trigger").toLowerCase();
  if (trigger.includes("one-time")) return true;

  // Real trigger endpoints (orders, subscriptions, …) are never one-time broadcasts.
  if (!isScheduleBroadcastAction(rule)) return false;

  const mode = ruleText(rule, "mode").toLowerCase();
  if (mode === "weekly" || mode === "trigger" || mode === "repeatable") {
    return false;
  }
  if (rule.isRepeatable === true && readWeekday(rule) !== null) return false;
  return true;
}

export function mapApiNotificationRule(
  rule: ApiNotificationRule,
  index: number,
): PushNotification {
  const recordId = rule.id;
  const weekly = isWeeklyRule(rule);
  return {
    id: preferModelId(
      rule,
      ["notificationCode", "notificationRuleCode", "ruleCode", "code"],
      recordId ?? `PN-${String(index + 1).padStart(3, "0")}`,
    ),
    recordId,
    trigger: ruleText(rule, "trigger"),
    action: rule.action?.trim() || rule.actionEndpoint?.trim() || "",
    httpMethod:
      (rule.httpMethod ?? rule.triggerMethod)?.trim().toUpperCase() || "",
    title: rule.title?.trim() || ruleText(rule, "header") || "",
    body: rule.subtext?.trim() || ruleText(rule, "description") || "",
    timing: readTiming(rule),
    scheduleDelay: readScheduleDelay(rule.scheduleDelay),
    scheduleUnit: rule.scheduleUnit?.trim().toLowerCase() || "minutes",
    iconUrl: ruleText(rule, "iconUrl"),
    isOneTime: !weekly && isOneTimeRule(rule),
    isWeekly: weekly,
    weekday: readWeekday(rule),
    scheduledFor: readScheduledFor(rule),
    isSent: rule.isSent === true,
    lastSentAt: readLastSentAt(rule),
    category: readCategory(rule),
    appDialogVisible: readRuleFlag(rule, "appDialogVisible"),
    appDialogHeadline: ruleText(rule, "appDialogHeadline"),
    appDialogBody: ruleText(rule, "appDialogBody"),
    appDialogCoverUrl: ruleText(rule, "appDialogCoverUrl"),
    zipCode: ruleText(rule, "zipCode"),
  };
}

export function normalizeCategoriesList(payload: unknown): ApiCategory[] {
  return normalizeNamedList<ApiCategory>(payload, [
    "categories",
    "data",
    "results",
  ]);
}
