import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

import { apiRequest } from "./client";
import type { ApiProduct } from "./types";
import {
  normalizeNamedList,
  normalizePaginatedList,
  pickNamedEntity,
} from "./normalize";

export type CreateProductPayload = {
  itemId: string;
  merchandisingName: string;
  sellingPrice: number;
  description?: string;
  marginSugPrice?: number;
  finalMargin?: string;
  isLive?: boolean;
  limitOrderQuantityToAvailableInventory?: boolean;
  limitOrderQuantityToInventory?: boolean;
  position?: number;
};

export type UpdateProductPayload = Partial<CreateProductPayload>;

export type ProductsListParams = {
  category?: string;
  type?: string;
  search?: string;
  isLive?: boolean;
  distributorId?: string;
  sourceId?: string;
};

export const productsApi = {
  list(params: ProductsListParams & { fresh?: boolean } = {}) {
    const search = new URLSearchParams();
    if (params.category) search.set("category", params.category);
    if (params.type) search.set("type", params.type);
    if (params.search) search.set("search", params.search);
    if (params.isLive != null) search.set("isLive", String(params.isLive));
    if (params.distributorId) search.set("distributorId", params.distributorId);
    if (params.sourceId) search.set("sourceId", params.sourceId);
    const qs = search.toString();
    return apiRequest<unknown>(`/products${qs ? `?${qs}` : ""}`).then(
      (payload) =>
        normalizeNamedList<ApiProduct>(payload, [
          "products",
          "items",
          "data",
          "results",
        ]),
    );
  },

  listPage(
    params: ProductsListParams & { page?: number; limit?: number } = {},
  ) {
    const page = params.page ?? 1;
    const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
    const search = new URLSearchParams();
    search.set("page", String(page));
    search.set("limit", String(limit));
    if (params.category) search.set("category", params.category);
    if (params.type) search.set("type", params.type);
    if (params.search) search.set("search", params.search);
    if (params.isLive != null) search.set("isLive", String(params.isLive));
    if (params.distributorId) search.set("distributorId", params.distributorId);
    if (params.sourceId) search.set("sourceId", params.sourceId);
    return apiRequest<unknown>(`/products?${search.toString()}`, {
      preserveEnvelope: true,
    }).then((payload) =>
      normalizePaginatedList<ApiProduct>(
        payload,
        ["products", "items", "data", "results"],
        { page, limit },
      ),
    );
  },

  create(body: CreateProductPayload) {
    return apiRequest<unknown>("/products", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiProduct>(payload, "product") ??
        (payload as ApiProduct),
    );
  },

  get(id: string) {
    return apiRequest<unknown>(`/products/${id}`).then(
      (payload) =>
        pickNamedEntity<ApiProduct>(payload, "product") ??
        (payload as ApiProduct),
    );
  },

  update(id: string, body: UpdateProductPayload) {
    return apiRequest<unknown>(`/products/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiProduct>(payload, "product") ??
        (payload as ApiProduct),
    );
  },

  reorder(items: Array<{ id: string; position: number }>) {
    return apiRequest<unknown>("/products/reorder", {
      method: "PATCH",
      body: JSON.stringify({
        items: items.map((item) => ({
          id: item.id,
          position: Math.round(item.position),
        })),
      }),
    });
  },

  remove(id: string) {
    return apiRequest<void>(`/products/${id}`, { method: "DELETE" });
  },

  listAllSuppliersHistory() {
    return apiRequest<unknown>("/products/suppliers");
  },

  listProductSuppliers(productId: string) {
    return apiRequest<unknown>(`/products/${productId}/suppliers`);
  },
};
