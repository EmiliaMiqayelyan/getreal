import { apiRequest } from "./client";
import { normalizeNamedList, pickNamedEntity } from "./normalize";

export type ApiDeliveryDay = {
  id: string;
  weekday: string;
  deadlineWeekday: string;
  deadlineHour: number;
  deadlineMinute: number;
  zipCodes?: string[];
  nextDeliveryDate?: string | null;
  nextCutoffDate?: string | null;
};

export type DeliveryDayPayload = {
  weekday?: string;
  deadlineWeekday?: string;
  deadlineHour?: number;
  deadlineMinute?: number;
  zipCodes?: string[];
};

export const deliveryDaysApi = {
  list(signal?: AbortSignal) {
    return apiRequest<unknown>("/delivery-days", { signal }).then((payload) =>
      normalizeNamedList<ApiDeliveryDay>(payload, [
        "deliveryDays",
        "data",
        "results",
      ]),
    );
  },

  create(body: DeliveryDayPayload) {
    return apiRequest<unknown>("/delivery-days", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiDeliveryDay>(payload, "deliveryDay") ??
        (payload as ApiDeliveryDay),
    );
  },

  update(id: string, body: DeliveryDayPayload) {
    return apiRequest<unknown>(`/delivery-days/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }).then(
      (payload) =>
        pickNamedEntity<ApiDeliveryDay>(payload, "deliveryDay") ??
        (payload as ApiDeliveryDay),
    );
  },

  assignZipCodes(id: string, zipCodes: string[]) {
    return apiRequest<unknown>(
      `/delivery-days/${encodeURIComponent(id)}/zip-codes`,
      {
        method: "PUT",
        body: JSON.stringify({ zipCodes }),
      },
    ).then(
      (payload) =>
        pickNamedEntity<ApiDeliveryDay>(payload, "deliveryDay") ??
        (payload as ApiDeliveryDay),
    );
  },

  remove(id: string) {
    return apiRequest<void>(`/delivery-days/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
};
