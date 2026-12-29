import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

import { apiRequest } from "./client";
import {
  normalizeNamedList,
  normalizePaginatedList,
  pickNamedEntity,
} from "./normalize";

export type ApiZipCode = {
  id: string;
  zipCode: string;
  city?: string | null;
  state?: string | null;
  deliveryDayId?: string | null;
  deliveryDay?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ListZipCodesParams = {
  search?: string;
  zipCode?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
};

export type CreateZipCodePayload = {
  zipCode?: string;
  zipCodes?: string[];
  city?: string | null;
  state?: string | null;
  deliveryDayId?: string | null;
  deliveryDay?: string | null;
};

export type UpdateZipCodePayload = {
  city?: string | null;
  state?: string | null;
  deliveryDayId?: string | null;
  deliveryDay?: string | null;
};

export type CreateZipCodeResult = {
  zipCode: ApiZipCode;
  zipCodes: ApiZipCode[];
};

function parseCreateResult(payload: unknown): CreateZipCodeResult {
  if (payload && typeof payload === "object") {
    const single = pickNamedEntity<ApiZipCode>(payload, "zipCode");
    const list = normalizeNamedList<ApiZipCode>(payload, [
      "zipCodes",
      "codes",
    ]);
    if (single) {
      return { zipCode: single, zipCodes: list.length ? list : [single] };
    }
    if (list.length) {
      return { zipCode: list[0], zipCodes: list };
    }
  }

  throw new Error("Unexpected zip code response.");
}

export const zipCodesApi = {
  list(params: ListZipCodesParams = {}) {
    const query = new URLSearchParams();
    if (params.search?.trim()) query.set("search", params.search.trim());
    if (params.zipCode?.trim()) query.set("zipCode", params.zipCode.trim());
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<unknown>(`/zip-codes${suffix}`, {
      signal: params.signal,
    }).then((payload) =>
      normalizeNamedList<ApiZipCode>(payload, [
        "zipCodes",
        "codes",
        "data",
        "results",
      ]),
    );
  },

  listPage(params: ListZipCodesParams = {}) {
    const page = params.page ?? 1;
    const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
    const query = new URLSearchParams();
    query.set("page", String(page));
    query.set("limit", String(limit));
    if (params.search?.trim()) query.set("search", params.search.trim());
    return apiRequest<unknown>(`/zip-codes?${query.toString()}`, {
      signal: params.signal,
      preserveEnvelope: true,
    }).then((payload) =>
      normalizePaginatedList<ApiZipCode>(
        payload,
        ["zipCodes", "codes", "data", "results"],
        { page, limit },
      ),
    );
  },

  create(body: CreateZipCodePayload) {
    return apiRequest<unknown>("/zip-codes", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(parseCreateResult);
  },

  update(idOrZipCode: string, body: UpdateZipCodePayload) {
    return apiRequest<unknown>(
      `/zip-codes/${encodeURIComponent(idOrZipCode)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ).then(
      (payload) =>
        pickNamedEntity<ApiZipCode>(payload, "zipCode") ??
        (payload as ApiZipCode),
    );
  },

  remove(idOrZipCode: string) {
    return apiRequest<void>(
      `/zip-codes/${encodeURIComponent(idOrZipCode)}`,
      { method: "DELETE" },
    );
  },
};
