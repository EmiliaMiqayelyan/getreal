import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

import { apiRequest } from "./client";
import type { ApiItem, ApiItemPhoto } from "./types";
import {
  normalizeNamedList,
  normalizePaginatedList,
  pickNamedEntity,
} from "./normalize";

export type CreateItemPayload = {
  name: string;
  /** Customer-facing name. Null clears a stored value. */
  merchandisingName?: string | null;
  /** Category name, e.g. Fruits or Vegetables. */
  category: string;
  subcategoryId?: string;
  distributorId: string;
  sourceId?: string;
  /** Integer cents. */
  buyingPrice: number;
  contents: number;
  buyingUnit?: string;
  singleItemUnit?: string;
  /**
   * Customer-facing weight text.
   * Null clears a stored value.
   */
  merchandiseWeight?: string | null;
  /**
   * Total case weight in lbs when Case by is Lbs / case.
   * Null clears a stored value.
   */
  totalCaseWeight?: number | null;
  description?: string;
  /** Stored as items.pre_order_information. */
  preOrderInformation?: string | null;
  /** Uploaded photos. Exactly one should have isPrimary when the list is non-empty. */
  photos?: ApiItemPhoto[];
};

export type UpdateItemPayload = Partial<
  Omit<CreateItemPayload, "distributorId">
> & {
  /** Pass null to clear the distributor link. */
  distributorId?: string | null;
};

const inflightCreates = new Map<string, Promise<ApiItem>>();

export type ItemsListParams = {
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  categoryId?: string;
  subcategoryId?: string;
  distributorId?: string;
  sourceId?: string;
  signal?: AbortSignal;
};

export const itemsApi = {
  list(_options?: { fresh?: boolean }) {
    return apiRequest<unknown>("/items").then((payload) =>
      normalizeNamedList<ApiItem>(payload, ["items", "data", "results"]),
    );
  },

  listPage(params: ItemsListParams = {}) {
    const page = params.page ?? 1;
    const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
    const search = new URLSearchParams();
    search.set("page", String(page));
    search.set("limit", String(limit));
    if (params.search) search.set("search", params.search);
    if (params.category) search.set("category", params.category);
    if (params.categoryId) search.set("categoryId", params.categoryId);
    if (params.subcategoryId) search.set("subcategoryId", params.subcategoryId);
    if (params.distributorId) search.set("distributorId", params.distributorId);
    if (params.sourceId) search.set("sourceId", params.sourceId);
    return apiRequest<unknown>(`/items?${search.toString()}`, {
      signal: params.signal,
      preserveEnvelope: true,
    }).then((payload) =>
      normalizePaginatedList<ApiItem>(
        payload,
        ["items", "data", "results"],
        { page, limit },
      ),
    );
  },

  getById(id: string) {
    return apiRequest<unknown>(`/items/${id}`).then(
      (payload) =>
        pickNamedEntity<ApiItem>(payload, "item") ?? (payload as ApiItem),
    );
  },

  create(body: CreateItemPayload) {
    const key = JSON.stringify(body);
    const pending = inflightCreates.get(key);
    if (pending) return pending;

    const request = apiRequest<unknown>("/items", {
      method: "POST",
      body: JSON.stringify(body),
    })
      .then(
        (payload) =>
          pickNamedEntity<ApiItem>(payload, "item") ?? (payload as ApiItem),
      )
      .finally(() => {
        inflightCreates.delete(key);
      });

    inflightCreates.set(key, request);
    return request;
  },

  update(id: string, body: UpdateItemPayload) {
    return apiRequest<unknown>(`/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiItem>(payload, "item") ?? (payload as ApiItem),
    );
  },

  remove(id: string) {
    return apiRequest<void>(`/items/${id}`, { method: "DELETE" });
  },
};
