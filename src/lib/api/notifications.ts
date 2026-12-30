import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

import { apiRequest } from "./client";
import type { ApiNotificationRule } from "./types";
import {
  normalizeNamedList,
  normalizePaginatedList,
  pickNamedEntity,
} from "./normalize";
import type { NotificationCategory } from "@/types/notification";

export type NotificationScheduleUnit =
  "seconds" | "minutes" | "hours" | "days" | "weeks";

export type NotificationRulePayload = {
  title: string;
  subtext: string;
  trigger: string;
  timing: "before" | "after";
  scheduleDelay: number;
  scheduleUnit: NotificationScheduleUnit;
  iconUrl?: string | null;
  appDialogVisible?: boolean;
  appDialogHeadline?: string | null;
  appDialogBody?: string | null;
  appDialogCoverUrl?: string | null;
  /** Target zip code; null sends to every zip code. Not accepted by the API yet. */
  zipCode?: string | null;
  action?: string;
  httpMethod?: string;
  /** Keeps trigger rules from being rewritten as one-time schedules on update. */
  isRepeatable?: boolean;
  mode?:
    "repeatable" | "trigger" | "weekly" | "one_time" | "scheduled" | "datetime";
};

/** POST /notification-rules/one-time — date + time are America/New_York. */
export type OneTimeNotificationPayload = {
  header: string;
  description: string;
  date: string;
  time: string;
  iconUrl?: string | null;
  category?: NotificationCategory | null;
  appDialogVisible?: boolean;
  appDialogHeadline?: string | null;
  appDialogBody?: string | null;
  appDialogCoverUrl?: string | null;
  /** Target zip code; null sends to every zip code. Not accepted by the API yet. */
  zipCode?: string | null;
};

/** Weekly recurring schedule — weekday 0=Sunday … 6=Saturday, time in America/New_York. */
export type RecurringNotificationPayload = {
  header: string;
  description: string;
  weekday: number;
  time: string;
  iconUrl?: string | null;
  category?: NotificationCategory | null;
  appDialogVisible?: boolean;
  appDialogHeadline?: string | null;
  appDialogBody?: string | null;
  appDialogCoverUrl?: string | null;
  /** Target zip code; null sends to every zip code. Not accepted by the API yet. */
  zipCode?: string | null;
  mode: "weekly";
  isRepeatable: true;
};

export type UpdateNotificationRulePayload = Partial<NotificationRulePayload> & {
  header?: string;
  description?: string;
  date?: string;
  time?: string;
  weekday?: number | null;
  scheduledFor?: string | null;
  isRepeatable?: boolean;
  mode?:
    "repeatable" | "trigger" | "weekly" | "one_time" | "scheduled" | "datetime";
  category?: NotificationCategory | null;
  appDialogVisible?: boolean;
  appDialogHeadline?: string | null;
  appDialogBody?: string | null;
  appDialogCoverUrl?: string | null;
  /** Target zip code; null sends to every zip code. Not accepted by the API yet. */
  zipCode?: string | null;
};

export type ApiNotificationTrigger = {
  key: string;
  name: string;
  category: string;
  action: string;
  httpMethod: string;
  targetStatus: string;
  defaultTitle: string;
  defaultBody: string;
  defaultIconId: string;
  allowedTimings: Array<"before" | "after">;
  description: string;
};

export type ApiNotificationIcon = {
  id: string;
  name: string;
  url: string;
  description: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function text(record: Record<string, unknown>, key: string): string {
  const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const value = record[key] ?? record[snake];
  return typeof value === "string" ? value.trim() : "";
}

function mapTrigger(raw: unknown): ApiNotificationTrigger | null {
  const record = asRecord(raw);
  if (!record) return null;
  const key = text(record, "key");
  const name = text(record, "name");
  if (!key && !name) return null;
  const timings = record.allowedTimings ?? record.allowed_timings;
  const allowed = Array.isArray(timings)
    ? timings.filter(
        (item): item is "before" | "after" =>
          item === "before" || item === "after",
      )
    : [];
  return {
    key: key || name,
    name: name || key,
    category: text(record, "category"),
    action: text(record, "action"),
    httpMethod: text(record, "httpMethod").toUpperCase(),
    targetStatus: text(record, "targetStatus"),
    defaultTitle: text(record, "defaultTitle"),
    defaultBody: text(record, "defaultBody"),
    defaultIconId: text(record, "defaultIconId"),
    allowedTimings: allowed.length ? allowed : ["before", "after"],
    description: text(record, "description"),
  };
}

function mapIcon(raw: unknown): ApiNotificationIcon | null {
  const record = asRecord(raw);
  if (!record) return null;
  const url = text(record, "url");
  if (!url) return null;
  const id = text(record, "id");
  const name = text(record, "name");
  return {
    id: id || url,
    name: name || "Icon",
    url,
    description: text(record, "description"),
  };
}

function pickRule(payload: unknown): ApiNotificationRule {
  return (
    pickNamedEntity<ApiNotificationRule>(payload, "notificationRule") ??
    pickNamedEntity<ApiNotificationRule>(payload, "rule") ??
    (payload as ApiNotificationRule)
  );
}

export const notificationRulesApi = {
  list(_options?: { fresh?: boolean }) {
    void _options;
    return apiRequest<unknown>("/notification-rules").then((payload) =>
      normalizeNamedList<ApiNotificationRule>(payload, [
        "notificationRules",
        "rules",
        "items",
        "data",
        "results",
      ]),
    );
  },

  listPage(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      trigger?: string;
      fresh?: boolean;
      signal?: AbortSignal;
    } = {},
  ) {
    const page = params.page ?? 1;
    const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
    const search = new URLSearchParams();
    search.set("page", String(page));
    search.set("limit", String(limit));
    if (params.search) search.set("search", params.search);
    if (params.trigger) search.set("trigger", params.trigger);
    return apiRequest<unknown>(`/notification-rules?${search.toString()}`, {
      signal: params.signal,
      preserveEnvelope: true,
    }).then((payload) =>
      normalizePaginatedList<ApiNotificationRule>(
        payload,
        ["notificationRules", "rules", "items", "data", "results"],
        { page, limit },
      ),
    );
  },

  triggers() {
    return apiRequest<unknown>("/notification-rules/triggers").then((payload) =>
      normalizeNamedList<unknown>(payload, [
        "triggers",
        "items",
        "data",
        "results",
      ])
        .map(mapTrigger)
        .filter((item): item is ApiNotificationTrigger => item !== null),
    );
  },

  icons() {
    return apiRequest<unknown>("/notification-rules/icons").then((payload) =>
      normalizeNamedList<unknown>(payload, [
        "icons",
        "items",
        "data",
        "results",
      ])
        .map(mapIcon)
        .filter((item): item is ApiNotificationIcon => item !== null),
    );
  },

  getById(id: string) {
    return apiRequest<unknown>(`/notification-rules/${id}`).then(pickRule);
  },

  create(body: NotificationRulePayload) {
    return apiRequest<unknown>("/notification-rules", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(pickRule);
  },

  createOneTime(body: OneTimeNotificationPayload) {
    return apiRequest<unknown>("/notification-rules/one-time", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(pickRule);
  },

  createRecurring(body: RecurringNotificationPayload) {
    return apiRequest<unknown>("/notification-rules", {
      method: "POST",
      body: JSON.stringify(body),
    }).then(pickRule);
  },

  update(id: string, body: UpdateNotificationRulePayload) {
    return apiRequest<unknown>(`/notification-rules/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }).then(pickRule);
  },

  remove(id: string) {
    return apiRequest<void>(`/notification-rules/${id}`, { method: "DELETE" });
  },
};
