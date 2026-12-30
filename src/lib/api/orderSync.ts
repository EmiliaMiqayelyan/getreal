import type { Distributor } from "@/types/distributor";
import type { Item } from "@/types/item";
import type { ProductForSale } from "@/types/productForSale";
import type {
  ManualOrderDraft,
  PlacedOrder,
  ReviewGroup,
} from "@/types/distributorOrder";

import { isApiConfigured } from "./client";
import { formatApiError } from "./errors";
import { ordersApi, type CreateOrderItemPayload } from "./orders";
import type { ApiOrder } from "./types";
import { toastFromApi } from "@/lib/toastBridge";
import { apiId, findByEntityRef, isUuid } from "@/utils/entityIds";

function findDistributor(
  nameOrId: string,
  distributors: Distributor[],
): Distributor | undefined {
  return (
    distributors.find(
      (entry) =>
        entry.name === nameOrId ||
        entry.id === nameOrId ||
        entry.recordId === nameOrId,
    ) ?? findByEntityRef(distributors, nameOrId)
  );
}

function findProductForLine(
  line: { sku?: string; itemName: string },
  products: ProductForSale[],
  catalogItems: Item[] = [],
): ProductForSale | undefined {
  const catalogItem =
    catalogItems.find(
      (item) => item.id === line.sku || item.recordId === line.sku,
    ) ?? null;

  return products.find((entry) => {
    if (
      line.sku &&
      (entry.itemId === line.sku ||
        entry.id === line.sku ||
        entry.recordId === line.sku)
    ) {
      return true;
    }
    if (
      catalogItem &&
      (entry.itemId === catalogItem.id || entry.itemId === catalogItem.recordId)
    ) {
      return true;
    }
    return (
      entry.merchandisingName === line.itemName ||
      entry.id === line.itemName ||
      entry.recordId === line.itemName
    );
  });
}

function toOrderItemPayloads(
  lines: Array<{
    sku?: string;
    itemName: string;
    quantity: number;
    productId?: string;
  }>,
  products: ProductForSale[],
  catalogItems: Item[] = [],
): { payloads: CreateOrderItemPayload[]; skipped: string[] } {
  const payloads: CreateOrderItemPayload[] = [];
  const skipped: string[] = [];
  for (const line of lines) {
    if (line.productId && isUuid(line.productId)) {
      payloads.push({
        productId: line.productId,
        quantity: Math.max(0.01, Number(line.quantity) || 1),
        frequency: "one_time",
      });
      continue;
    }
    const product = findProductForLine(line, products, catalogItems);
    if (!product) {
      skipped.push(line.itemName);
      continue;
    }
    const productId =
      product.recordId && isUuid(product.recordId)
        ? product.recordId
        : isUuid(product.id)
          ? product.id
          : apiId(product);
    if (!isUuid(productId)) {
      skipped.push(line.itemName);
      continue;
    }
    payloads.push({
      productId,
      quantity: Math.max(0.01, Number(line.quantity) || 1),
      frequency: "one_time",
    });
  }
  return { payloads, skipped };
}

/** Tell the user which lines were left out of a partially synced order. */
function warnSkippedLines(skipped: string[]) {
  if (skipped.length === 0) return;
  toastFromApi(
    `Order synced without ${skipped.length === 1 ? "this item" : "these items"} (no matching product for sale): ${skipped.join(", ")}.`,
    "error",
  );
}

function distributorRecordId(
  distributor: Distributor | undefined,
  explicitId?: string,
) {
  if (explicitId && isUuid(explicitId)) return explicitId;
  if (!distributor) return undefined;
  if (isUuid(distributor.recordId)) return distributor.recordId;
  if (isUuid(distributor.id)) return distributor.id;
  return undefined;
}

async function postDistributorOrder(input: {
  distributorId: string;
  items: CreateOrderItemPayload[];
  deliveryDate?: string;
}): Promise<ApiOrder | null> {
  const distributorId = input.distributorId;
  if (!distributorId) {
    toastFromApi(
      "Could not sync order: distributor has no server id.",
      "error",
    );
    return null;
  }
  const body: Parameters<typeof ordersApi.create>[0] = {
    type: "distributor",
    distributorId,
    communicationChannel: "quickbooks",
    items: input.items,
  };
  if (input.deliveryDate) {
    const parsed = Date.parse(input.deliveryDate);
    body.deliveryDate = Number.isNaN(parsed)
      ? input.deliveryDate
      : new Date(parsed).toISOString();
  }

  try {
    return await ordersApi.create(body);
  } catch (error) {
    toastFromApi(
      formatApiError(error, "Failed to sync distributor order."),
      "error",
    );
    return null;
  }
}

/**
 * Push one source group to POST /orders.
 * `distributorId` and each `productId` must be UUIDs.
 */
export async function syncReviewGroupOrder(
  group: ReviewGroup,
  distributors: Distributor[],
  products: ProductForSale[],
  catalogItems: Item[] = [],
  deliveryDate?: string,
): Promise<ApiOrder | null> {
  if (!isApiConfigured()) return null;

  const distributor = findDistributor(group.distributor, distributors);
  const distributorId = distributorRecordId(distributor, group.distributorId);
  if (!distributorId) {
    toastFromApi(
      `Could not sync order: distributor "${group.distributor}" has no API id.`,
      "error",
    );
    return null;
  }

  const { payloads: items, skipped } = toOrderItemPayloads(
    group.items,
    products,
    catalogItems,
  );
  if (items.length === 0) {
    toastFromApi(
      "Could not sync order: no matching products for sale were found.",
      "error",
    );
    return null;
  }

  const created = await postDistributorOrder({
    distributorId,
    items,
    deliveryDate,
  });
  if (created) warnSkippedLines(skipped);
  return created;
}

/**
 * Persist a Create Manual Order draft via POST /orders so it survives refresh.
 */
export async function syncManualDistributorOrder(
  draft: ManualOrderDraft,
  distributors: Distributor[],
  products: ProductForSale[],
  catalogItems: Item[] = [],
): Promise<ApiOrder | null> {
  if (!isApiConfigured()) return null;

  const distributor = findDistributor(draft.distributor, distributors);
  const distributorId = distributorRecordId(distributor);
  if (!distributorId) {
    toastFromApi(
      `Could not sync order: distributor "${draft.distributor}" has no API id.`,
      "error",
    );
    return null;
  }

  const { payloads: items, skipped } = toOrderItemPayloads(
    draft.items,
    products,
    catalogItems,
  );
  if (items.length === 0) {
    toastFromApi(
      "Could not sync order: add matching products for sale for these items first.",
      "error",
    );
    return null;
  }

  const created = await postDistributorOrder({
    distributorId,
    items,
    deliveryDate: draft.deliveryDateIso,
  });
  if (created) warnSkippedLines(skipped);
  return created;
}

function editDeliveryDate(value?: string) {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? value : new Date(parsed).toISOString();
}

async function patchDistributorOrder(
  orderId: string,
  items: CreateOrderItemPayload[],
  deliveryDate?: string,
): Promise<ApiOrder | null> {
  try {
    return await ordersApi.edit(orderId, {
      items,
      deliveryDate: editDeliveryDate(deliveryDate),
    });
  } catch (error) {
    toastFromApi(
      formatApiError(error, "Failed to update distributor order."),
      "error",
    );
    return null;
  }
}

function memberOrderId(order: PlacedOrder) {
  if (order.recordId && isUuid(order.recordId)) return order.recordId;
  if (isUuid(order.id)) return order.id;
  return "";
}

/**
 * Save edits to a placed distributor order. Merged display rows update each
 * member order, matching lines by product id and source.
 */
export async function syncEditedDistributorOrder(
  members: PlacedOrder[],
  draft: ManualOrderDraft,
  products: ProductForSale[],
  catalogItems: Item[] = [],
): Promise<boolean> {
  if (!isApiConfigured()) return true;

  const { payloads, skipped } = toOrderItemPayloads(
    draft.items,
    products,
    catalogItems,
  );
  if (payloads.length === 0) {
    toastFromApi(
      "Could not update order: add matching products for sale for these items first.",
      "error",
    );
    return false;
  }
  // PATCH replaces the order's whole item list. Saving without a line would
  // quietly drop it from the order, so stop and say which line is the problem.
  if (skipped.length > 0) {
    toastFromApi(
      `Could not update order: no matching product for sale for ${skipped.join(", ")}. Remove ${skipped.length === 1 ? "it" : "them"} or add a product for sale first.`,
      "error",
    );
    return false;
  }

  const targets = members
    .map((order) => ({ order, id: memberOrderId(order) }))
    .filter((entry) => entry.id);
  if (targets.length === 0) {
    toastFromApi(
      "Could not update order: this order has no server id.",
      "error",
    );
    return false;
  }

  if (targets.length === 1) {
    const updated = await patchDistributorOrder(
      targets[0].id,
      payloads,
      draft.deliveryDateIso,
    );
    return Boolean(updated);
  }

  const productOwner = new Map<string, string>();
  const sourceOwner = new Map<string, string>();
  for (const { order, id } of targets) {
    for (const item of order.items) {
      if (
        item.productId &&
        isUuid(item.productId) &&
        !productOwner.has(item.productId)
      ) {
        productOwner.set(item.productId, id);
      }
      const source = item.source.trim().toLowerCase();
      if (source && !sourceOwner.has(source)) sourceOwner.set(source, id);
    }
  }

  const grouped = new Map<string, CreateOrderItemPayload[]>();
  for (const { id } of targets) grouped.set(id, []);
  const fallbackId = targets[0].id;

  for (const payload of payloads) {
    const line = draft.items.find(
      (item) => item.productId === payload.productId,
    );
    const source = line?.source.trim().toLowerCase() ?? "";
    const owner =
      productOwner.get(payload.productId) ||
      (source ? sourceOwner.get(source) : undefined) ||
      fallbackId;
    grouped.get(owner)?.push(payload);
  }

  // Save the orders that keep items first. Cancel emptied members only after
  // every edit succeeds, so a failed edit never leaves lines cancelled.
  const toEdit = targets.filter(({ id }) => (grouped.get(id) ?? []).length > 0);
  const toCancel = targets.filter(
    ({ id }) => (grouped.get(id) ?? []).length === 0,
  );
  try {
    for (const { id } of toEdit) {
      const updated = await ordersApi.edit(id, {
        items: grouped.get(id) ?? [],
        deliveryDate: editDeliveryDate(draft.deliveryDateIso),
      });
      if (!updated) return false;
    }
    for (const { id } of toCancel) {
      await ordersApi.updateStatus(id, "cancelled");
    }
    return true;
  } catch (error) {
    toastFromApi(
      formatApiError(error, "Failed to update distributor order."),
      "error",
    );
    return false;
  }
}

/** Cancel every member of a placed distributor order that is still open. */
export async function cancelPlacedDistributorOrders(
  members: PlacedOrder[],
): Promise<boolean> {
  if (!isApiConfigured()) return true;
  const ids = [...new Set(members.map(memberOrderId).filter(Boolean))];
  if (ids.length === 0) {
    toastFromApi(
      "Could not delete order: this order has no server id.",
      "error",
    );
    return false;
  }
  try {
    for (const id of ids) {
      await ordersApi.updateStatus(id, "cancelled");
    }
    return true;
  } catch (error) {
    toastFromApi(
      formatApiError(error, "Failed to delete distributor order."),
      "error",
    );
    return false;
  }
}
