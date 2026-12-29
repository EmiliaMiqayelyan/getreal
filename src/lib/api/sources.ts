import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

import { apiRequest } from "./client";
import type { ApiSource } from "./types";
import {
  normalizeNamedList,
  normalizePaginatedList,
  pickNamedEntity,
} from "./normalize";

export type CreateSourcePayload = {
  name: string;
  distributorId: string;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  logoUrl?: string;
};

export type UpdateSourcePayload = Partial<
  Omit<CreateSourcePayload, "distributorId">
> & {
  /** Pass null to clear the distributor link. */
  distributorId?: string | null;
};

export const sourcesApi = {
  list(_options?: { fresh?: boolean }) {
    return apiRequest<unknown>("/sources").then((payload) =>
      normalizeNamedList<ApiSource>(payload, ["sources", "data", "results"]),
    );
  },

  listPage(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      distributorId?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const page = params.page ?? 1;
    const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
    const search = new URLSearchParams();
    search.set("page", String(page));
    search.set("limit", String(limit));
    if (params.search) search.set("search", params.search);
    if (params.distributorId) search.set("distributorId", params.distributorId);
    return apiRequest<unknown>(`/sources?${search.toString()}`, {
      signal: params.signal,
      preserveEnvelope: true,
    }).then((payload) =>
      normalizePaginatedList<ApiSource>(
        payload,
        ["sources", "data", "results"],
        { page, limit },
      ),
    );
  },

  getById(id: string) {
    return apiRequest<unknown>(`/sources/${id}`).then(
      (payload) =>
        pickNamedEntity<ApiSource>(payload, "source") ??
        (payload as ApiSource),
    );
  },

  create(body: CreateSourcePayload) {
    return apiRequest<unknown>("/sources", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiSource>(payload, "source") ??
        (payload as ApiSource),
    );
  },

  update(id: string, body: UpdateSourcePayload) {
    return apiRequest<unknown>(`/sources/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiSource>(payload, "source") ??
        (payload as ApiSource),
    );
  },

  remove(id: string) {
    return apiRequest<void>(`/sources/${id}`, { method: "DELETE" });
  },
};
