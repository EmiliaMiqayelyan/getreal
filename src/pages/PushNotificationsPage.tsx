import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { PaginationBar } from "@/components/ui/PaginationBar";
import { Box, ChevronDown, Plus, Upload } from "lucide-react";

import { Header } from "@/components/layout/AdminHeader";
import { Button, ButtonSpinner } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { Input } from "@/components/ui/Input";
import { IdPill } from "@/components/ui/Badge";
import { AppLoader } from "@/components/ui/AppLoader";
import { Modal } from "@/components/ui/Modal";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select, type SelectOption } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { useAbortableEffect } from "@/hooks/useAbortableEffect";
import { useApiFeedback } from "@/hooks/useApiFeedback";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useFloatingMenu } from "@/hooks/useFloatingMenu";
import { useRolesUsers } from "@/context/RolesUsersContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePagedList } from "@/hooks/usePagedList";
import {
  isApiConfigured,
  isUploadableImage,
  mapApiNotificationRule,
  notificationRulesApi,
  uploadImage,
  zipCodesApi,
} from "@/lib/api";
import type {
  ApiNotificationIcon,
  ApiNotificationTrigger,
  NotificationRulePayload,
  NotificationScheduleUnit,
  OneTimeNotificationPayload,
  RecurringNotificationPayload,
  UpdateNotificationRulePayload,
} from "@/lib/api/notifications";
import type { ApiNotificationRule } from "@/lib/api/types";
import type { PushNotification } from "@/types/notification";
import { cn } from "@/utils/cn";
import { recordRef } from "@/utils/entityIds";
import { floatingMenuStyle } from "@/utils/floatingMenu";

const LINK_BLUE = "#3B82F6";

const NOTIFICATION_COLUMNS =
  "grid grid-cols-[120px_minmax(120px,0.4fr)_132px_168px_minmax(140px,0.9fr)_minmax(180px,1.4fr)_48px] items-center gap-x-4";

const PERIOD_UNIT: Record<string, string> = {
  second: "sec",
  seconds: "sec",
  minute: "min",
  minutes: "min",
  hour: "hr",
  hours: "hr",
  day: "day",
  days: "day",
  week: "wk",
  weeks: "wk",
};

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

const FIELD_LABEL = "mb-2 block text-[13px] font-medium text-[#111118]";
const FIELD_HINT = "mt-1 text-right text-[12px] text-[#8A8A8A]";
const NY_TZ = "America/New_York";

const WEEKDAY_OPTIONS: SelectOption[] = [
  { value: "0", label: "Sunday" },
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
];

const SOURCE_OPTIONS: SelectOption[] = [
  { value: "trigger", label: "Action (Trigger)" },
  { value: "schedule", label: "Schedule" },
];

const SCHEDULE_KIND_OPTIONS: SelectOption[] = [
  { value: "recurring", label: "Recurring" },
  { value: "one_time", label: "One Time" },
];

type DraftPeriod = "" | "before" | "after";
type SourceKind = "trigger" | "schedule";
type ScheduleKind = "recurring" | "one_time";

type Draft = {
  id?: string;
  recordId?: string;
  sourceKind: SourceKind;
  scheduleKind: ScheduleKind;
  triggerKey: string;
  period: DraftPeriod;
  days: string;
  hours: string;
  minutes: string;
  header: string;
  description: string;
  iconUrl: string;
  action: string;
  httpMethod: string;
  date: string;
  time: string;
  weekday: string;
  isSent: boolean;
  appDialogVisible: boolean;
  appDialogHeadline: string;
  appDialogBody: string;
  appDialogCoverUrl: string;
  /** "" means all zip codes. */
  zipCode: string;
};

function emptyDraft(): Draft {
  return {
    sourceKind: "trigger",
    scheduleKind: "one_time",
    triggerKey: "",
    period: "",
    days: "",
    hours: "",
    minutes: "",
    header: "",
    description: "",
    iconUrl: "",
    action: "",
    httpMethod: "",
    date: "",
    time: "09:00",
    weekday: "",
    isSent: false,
    appDialogVisible: false,
    appDialogHeadline: "",
    appDialogBody: "",
    appDialogCoverUrl: "",
    zipCode: "",
  };
}

function weekdayLabel(weekday: number | null): string {
  if (weekday === null || weekday < 0 || weekday > 6) return "Weekly";
  return WEEKDAY_OPTIONS[weekday]?.label ?? "Weekly";
}

function formatWeeklySchedule(
  weekday: number | null,
  scheduledFor: string | null,
): string {
  const day = weekdayLabel(weekday);
  if (!scheduledFor?.trim()) return `${day}s`;
  const parsed = new Date(scheduledFor);
  if (Number.isNaN(parsed.getTime())) return `${day}s`;
  const time = parsed.toLocaleTimeString("en-US", {
    timeZone: NY_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${day}s at ${time} ET`;
}

function dataTriggerLabel(item: PushNotification): string {
  if (item.isWeekly) return "Schedule · Recurring";
  if (item.isOneTime) return "Schedule · One Time";
  const named = item.trigger.trim();
  if (named) return named;
  return [item.httpMethod, item.action].filter(Boolean).join(" ");
}

/** Split an ISO datetime into Eastern date (YYYY-MM-DD) + 24h time (HH:mm). */
function partsFromScheduledFor(value: string | null | undefined): {
  date: string;
  time: string;
} {
  if (!value?.trim()) return { date: "", time: "09:00" };
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return { date: "", time: "09:00" };
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: NY_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: NY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
  return { date, time };
}

function formatScheduledFor(value: string | null | undefined): string {
  if (!value?.trim()) return "One-time";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "One-time";
  return `${parsed.toLocaleString("en-US", {
    timeZone: NY_TZ,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })} ET`;
}

function formatLastSentAt(value: string | null | undefined): string {
  if (!value?.trim()) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(parsed);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${read("month")} ${read("day")}, ${read("year")} ${read("hour")}:${read("minute")} ${read("dayPeriod")} ET`;
}

function formatDuration(delay: number, unit: string): string {
  if (unit === "minutes" && delay >= MINUTES_PER_HOUR) {
    const days = Math.floor(delay / MINUTES_PER_DAY);
    const hours = Math.floor((delay % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
    const minutes = delay % MINUTES_PER_HOUR;
    return [
      days ? `${days}day` : "",
      hours ? `${hours}hr` : "",
      minutes ? `${minutes}min` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  const normalized = unit.trim().toLowerCase();
  const abbr = PERIOD_UNIT[normalized] ?? (normalized || "min");
  return `${delay}${abbr}`;
}

/** "Before 1min". Immediate rules (no delay) leave the period blank. */
function formatPeriod(timing: string, delay: number, unit: string): string {
  if (!Number.isFinite(delay) || delay <= 0) return "";
  const when =
    timing === "before" ? "Before" : timing === "after" ? "After" : "";
  const body = formatDuration(delay, unit);
  return when ? `${when} ${body}` : body;
}

function positiveInt(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return 0;
  return parsed;
}

function toTotalMinutes(delay: number, unit: string): number {
  const amount = Number.isFinite(delay) && delay > 0 ? Math.floor(delay) : 0;
  switch (unit) {
    case "weeks":
      return amount * 7 * MINUTES_PER_DAY;
    case "days":
      return amount * MINUTES_PER_DAY;
    case "hours":
      return amount * MINUTES_PER_HOUR;
    case "seconds":
      return Math.round(amount / 60);
    default:
      return amount;
  }
}

function splitSchedule(delay: number, unit: string) {
  const total = toTotalMinutes(delay, unit);
  if (!total) return { days: "", hours: "", minutes: "" };
  const days = Math.floor(total / MINUTES_PER_DAY);
  const hours = Math.floor((total % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
  const minutes = total % MINUTES_PER_HOUR;
  return {
    days: days ? String(days) : "",
    hours: hours ? String(hours) : "",
    minutes: minutes ? String(minutes) : "",
  };
}

function scheduleFromParts(
  days: string,
  hours: string,
  minutes: string,
): { scheduleDelay: number; scheduleUnit: NotificationScheduleUnit } {
  const dayCount = positiveInt(days);
  const hourCount = positiveInt(hours);
  const minuteCount = positiveInt(minutes);
  if (dayCount && !hourCount && !minuteCount) {
    return { scheduleDelay: dayCount, scheduleUnit: "days" };
  }
  if (hourCount && !dayCount && !minuteCount) {
    return { scheduleDelay: hourCount, scheduleUnit: "hours" };
  }
  if (!dayCount && !hourCount) {
    return { scheduleDelay: minuteCount, scheduleUnit: "minutes" };
  }
  return {
    scheduleDelay:
      dayCount * MINUTES_PER_DAY + hourCount * MINUTES_PER_HOUR + minuteCount,
    scheduleUnit: "minutes",
  };
}

function selectedPeriod(timing: string, delay: number): DraftPeriod {
  if (timing === "before") return "before";
  if (timing === "after" && delay > 0) return "after";
  return "";
}

function matchTrigger(
  triggers: ApiNotificationTrigger[],
  value: string,
): ApiNotificationTrigger | undefined {
  const needle = value.trim().toLowerCase();
  if (!needle) return undefined;
  return triggers.find(
    (trigger) =>
      trigger.key.toLowerCase() === needle ||
      trigger.name.toLowerCase() === needle,
  );
}

function draftFromNotification(
  item: PushNotification,
  triggers: ApiNotificationTrigger[],
): Draft {
  const parts = splitSchedule(item.scheduleDelay, item.scheduleUnit);
  const match = matchTrigger(triggers, item.trigger);
  const scheduled = partsFromScheduledFor(item.scheduledFor);
  const isSchedule = item.isWeekly || item.isOneTime;
  return {
    id: item.id,
    recordId: item.recordId,
    sourceKind: isSchedule ? "schedule" : "trigger",
    scheduleKind: item.isWeekly ? "recurring" : "one_time",
    triggerKey: match?.key || item.trigger,
    period: selectedPeriod(item.timing, item.scheduleDelay),
    days: parts.days,
    hours: parts.hours,
    minutes: parts.minutes,
    header: item.title,
    description: item.body,
    iconUrl: item.iconUrl,
    action: item.action,
    httpMethod: item.httpMethod,
    date: scheduled.date,
    time: scheduled.time,
    weekday: item.weekday !== null ? String(item.weekday) : "",
    isSent: item.isSent,
    appDialogVisible: item.appDialogVisible,
    appDialogHeadline: item.appDialogHeadline,
    appDialogBody: item.appDialogBody,
    appDialogCoverUrl: item.appDialogCoverUrl,
    zipCode: item.zipCode,
  };
}

function appDialogPayload(draft: Draft) {
  return {
    appDialogVisible: draft.appDialogVisible,
    appDialogHeadline: draft.appDialogHeadline.trim() || null,
    appDialogBody: draft.appDialogBody.trim() || null,
    appDialogCoverUrl: draft.appDialogCoverUrl.trim() || null,
  };
}

/**
 * The notification-rule endpoints do not accept a zip code yet. Until they do,
 * the dropdown stays on "All zip codes" and nothing extra is sent. Flip this
 * once the backend ships `zipCode` on notification rules.
 */
const ZIP_TARGETING_API_READY = false;

const ALL_ZIP_CODES_OPTION: SelectOption = {
  value: "",
  label: "All zip codes",
};

function zipTargetPayload(draft: Draft): { zipCode?: string | null } {
  if (!ZIP_TARGETING_API_READY) return {};
  return { zipCode: draft.zipCode.trim() || null };
}

function dialogFieldsReady(draft: Draft): boolean {
  if (!draft.appDialogVisible) return true;
  return Boolean(draft.appDialogHeadline.trim() && draft.appDialogBody.trim());
}

/** The icons endpoint owns the real address. Send that URL, never a file name. */
function resolveIconUrl(
  value: string,
  icons: ApiNotificationIcon[],
): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const byUrl = icons.find((icon) => icon.url === trimmed);
  if (byUrl) return byUrl.url;
  const bare = decodeURIComponent(trimmed.split("/").pop() ?? trimmed).replace(
    /\.svg$/i,
    "",
  );
  const byId = icons.find((icon) => icon.id === trimmed || icon.id === bare);
  if (byId) return byId.url;
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function toPayload(
  draft: Draft,
  triggers: ApiNotificationTrigger[],
  icons: ApiNotificationIcon[],
): NotificationRulePayload | null {
  if (draft.sourceKind !== "trigger") return null;
  const title = draft.header.trim();
  const subtext = draft.description.trim();
  const match = matchTrigger(triggers, draft.triggerKey);
  const trigger = match?.name || draft.triggerKey.trim();
  if (!trigger || !title || !subtext) return null;
  const schedule = scheduleFromParts(draft.days, draft.hours, draft.minutes);
  const timing = draft.period === "before" ? "before" : "after";
  return {
    title,
    subtext,
    trigger,
    timing,
    scheduleDelay: schedule.scheduleDelay,
    scheduleUnit: schedule.scheduleUnit,
    iconUrl: resolveIconUrl(draft.iconUrl, icons),
    ...appDialogPayload(draft),
    // Explicit so PATCH heals rules that were mis-labeled as one-time.
    isRepeatable: true,
    mode: "trigger",
    ...(!match && draft.action
      ? { action: draft.action, httpMethod: draft.httpMethod || "POST" }
      : {}),
  };
}

function toOneTimePayload(
  draft: Draft,
  icons: ApiNotificationIcon[],
): OneTimeNotificationPayload | null {
  if (draft.sourceKind !== "schedule" || draft.scheduleKind !== "one_time") {
    return null;
  }
  const header = draft.header.trim();
  const description = draft.description.trim();
  const date = draft.date.trim();
  const time = draft.time.trim();
  if (!header || !description || !date || !time) return null;
  return {
    header,
    description,
    date,
    time,
    iconUrl: resolveIconUrl(draft.iconUrl, icons),
    ...appDialogPayload(draft),
  };
}

function toRecurringPayload(
  draft: Draft,
  icons: ApiNotificationIcon[],
): RecurringNotificationPayload | null {
  if (draft.sourceKind !== "schedule" || draft.scheduleKind !== "recurring") {
    return null;
  }
  const header = draft.header.trim();
  const description = draft.description.trim();
  const time = draft.time.trim();
  const weekday = Number(draft.weekday);
  if (
    !header ||
    !description ||
    !time ||
    !Number.isInteger(weekday) ||
    weekday < 0 ||
    weekday > 6
  ) {
    return null;
  }
  return {
    header,
    description,
    weekday,
    time,
    iconUrl: resolveIconUrl(draft.iconUrl, icons),
    ...appDialogPayload(draft),
    mode: "weekly",
    isRepeatable: true,
  };
}

function countOptions(max: number, current: string): SelectOption[] {
  const values = Array.from({ length: max }, (_, index) => String(index + 1));
  if (current && !values.includes(current) && positiveInt(current) > 0) {
    values.push(current);
    values.sort((left, right) => Number(left) - Number(right));
  }
  return [
    { value: "", label: "Select" },
    ...values.map((value) => ({ value, label: value })),
  ];
}

function IconPicker({
  icons,
  value,
  onChange,
}: {
  icons: ApiNotificationIcon[];
  value: string;
  onChange: (url: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const menuBox = useFloatingMenu(open, buttonRef, listRef, {
    minWidth: 260,
    maxHeight: 320,
  });
  const selected = icons.find((icon) => icon.url === value);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        rootRef.current?.contains(target) ||
        listRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Close only this popover, not a dialog underneath it.
        event.stopPropagation();
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Select Icon"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className="flex items-center gap-3"
      >
        <span
          className={cn(
            "flex size-11 items-center justify-center overflow-hidden",
            !selected && "rounded-full bg-[#E7F2FC]",
          )}
        >
          {selected ? (
            <img src={selected.url} alt="" className="size-11 object-contain" />
          ) : (
            <Box size={18} className="text-[#3B82F6]" strokeWidth={1.75} />
          )}
        </span>
        <span className="text-[14px] text-[#111118]">
          {selected?.name ?? "Select Icon"}
        </span>
        <ChevronDown
          size={16}
          className={cn(
            "text-[#111118] transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open
        ? createPortal(
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label="Select Icon"
              data-scroll-lock-allow
              className="fixed z-[80] overflow-y-auto overscroll-contain rounded-[8px] border border-[#00000014] bg-white py-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
              style={floatingMenuStyle(menuBox)}
            >
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={!value}
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                  className="flex h-9 w-full items-center px-3 text-left text-[13px] text-[#111118] hover:bg-[#F5F5F3]"
                >
                  Select Icon
                </button>
              </li>
              {icons.map((icon) => {
                const isSelected = icon.url === value;
                return (
                  <li key={icon.id || icon.url}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(icon.url);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex h-11 w-full items-center gap-2 px-3 text-left text-[13px]",
                        isSelected
                          ? "bg-[#28402B] text-white"
                          : "text-[#111118] hover:bg-[#F5F5F3]",
                      )}
                    >
                      <img
                        src={icon.url}
                        alt=""
                        className="size-8 shrink-0 object-contain"
                      />
                      <span className="truncate">{icon.name}</span>
                    </button>
                  </li>
                );
              })}
              {!icons.length ? (
                <li className="px-3 py-2 text-[13px] text-[#8A8A8A]">
                  No icons available
                </li>
              ) : null}
            </ul>,
            document.body,
          )
        : null}
    </div>
  );
}

export default function PushNotificationsPage() {
  useDocumentTitle("Push Notifications");
  const { sessionPermissions } = useRolesUsers();
  const canCreateNotification = sessionPermissions.notificationsCreate;
  const canEditNotification = sessionPermissions.notificationsEdit;
  const canDeleteNotification = sessionPermissions.notificationsDelete;

  const apiConfigured = isApiConfigured();
  const { notifyApiError, showSuccess } = useApiFeedback();
  const [items, setItems] = useState<PushNotification[]>([]);
  const [triggerCatalog, setTriggerCatalog] = useState<
    ApiNotificationTrigger[]
  >([]);
  const [iconCatalog, setIconCatalog] = useState<ApiNotificationIcon[]>([]);
  const [zipOptions, setZipOptions] = useState<SelectOption[]>([
    ALL_ZIP_CODES_OPTION,
  ]);
  const [loading, setLoading] = useState(apiConfigured);
  const rulesLoadRef = useRef(0);
  const editRequestRef = useRef(0);
  const [pending, setPending] = useState<null | "save" | "remove">(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [triggerFilter, setTriggerFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_LIMIT);
  const [total, setTotal] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  /** True once the user changes the open draft, so a late load cannot replace it. */
  const draftEditedRef = useRef(false);
  const [coverError, setCoverError] = useState("");
  const coverFileRef = useRef<File | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const triggerCatalogRef = useRef(triggerCatalog);
  triggerCatalogRef.current = triggerCatalog;

  const clientFiltersActive = Boolean(triggerFilter);
  const clientPaged = !apiConfigured || clientFiltersActive;

  const filterKey = `${debouncedQuery}|${triggerFilter}|${pageSize}`;
  const [activeFilterKey, setActiveFilterKey] = useState(filterKey);
  if (filterKey !== activeFilterKey) {
    setActiveFilterKey(filterKey);
    setPage(1);
  }

  useAbortableEffect(
    async (signal) => {
      if (!apiConfigured) {
        setItems([]);
        setLoading(false);
        return;
      }
      const loadId = ++rulesLoadRef.current;
      setLoading(true);
      try {
        if (clientFiltersActive) {
          const rules = await notificationRulesApi.list({ fresh: true });
          if (signal.aborted || loadId !== rulesLoadRef.current) return;
          setItems(rules.map(mapApiNotificationRule));
          setTotal(rules.length);
        } else {
          const result = await notificationRulesApi.listPage({
            page,
            limit: pageSize,
            search: debouncedQuery || undefined,
            signal,
          });
          if (signal.aborted || loadId !== rulesLoadRef.current) return;
          setItems(result.items.map(mapApiNotificationRule));
          setTotal(result.total);
        }
      } catch (error) {
        if (signal.aborted) return;
        notifyApiError(error, "Failed to load notifications.");
      } finally {
        if (!signal.aborted && loadId === rulesLoadRef.current) {
          setLoading(false);
        }
      }
    },
    [
      apiConfigured,
      clientFiltersActive,
      debouncedQuery,
      notifyApiError,
      page,
      pageSize,
      reloadKey,
    ],
  );

  useEffect(() => {
    if (!apiConfigured) return;
    let cancelled = false;
    void Promise.all([
      notificationRulesApi.triggers(),
      notificationRulesApi.icons(),
    ])
      .then(([triggers, icons]) => {
        if (cancelled) return;
        setTriggerCatalog(triggers);
        setIconCatalog(icons);
      })
      .catch((error) => {
        if (cancelled) return;
        notifyApiError(error, "Failed to load notification options.");
      });
    return () => {
      cancelled = true;
    };
  }, [apiConfigured, notifyApiError]);

  useEffect(() => {
    if (!apiConfigured || !modalOpen) return;
    const controller = new AbortController();
    zipCodesApi
      .list({ signal: controller.signal })
      .then((zips) => {
        const codes = Array.from(
          new Set(zips.map((zip) => zip.zipCode?.trim()).filter(Boolean)),
        ).sort();
        setZipOptions([
          ALL_ZIP_CODES_OPTION,
          ...codes.map((code) => ({
            value: code,
            label: code,
            disabled: !ZIP_TARGETING_API_READY,
          })),
        ]);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        notifyApiError(error, "Failed to load zip codes.");
      });
    return () => controller.abort();
  }, [apiConfigured, modalOpen, notifyApiError]);

  useEffect(() => {
    if (!modalOpen || !triggerCatalog.length) return;
    setDraft((current) => {
      const match = matchTrigger(triggerCatalog, current.triggerKey);
      if (!match || match.key === current.triggerKey) return current;
      return { ...current, triggerKey: match.key };
    });
  }, [modalOpen, triggerCatalog]);

  const triggers = useMemo(
    () =>
      Array.from(
        new Set([
          "Schedule · Recurring",
          "Schedule · One Time",
          ...triggerCatalog.map((entry) => entry.name),
          ...items.map((item) => dataTriggerLabel(item)),
        ]),
      )
        .filter(Boolean)
        .sort(),
    [items, triggerCatalog],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const trigger = dataTriggerLabel(item);
      const matchesQuery =
        !clientPaged ||
        !q ||
        item.id.toLowerCase().includes(q) ||
        trigger.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q);
      const matchesTrigger =
        !clientPaged || !triggerFilter || trigger === triggerFilter;
      return matchesQuery && matchesTrigger;
    });
  }, [clientPaged, items, query, triggerFilter]);

  const listWindow = usePagedList(
    filtered,
    `${query}|${triggerFilter}|${pageSize}`,
  );
  const visibleRows = clientPaged ? listWindow.visible : items;
  const paginationPage = clientPaged ? listWindow.page : page;
  const paginationTotal = clientPaged ? listWindow.total : total;
  const paginationSize = clientPaged ? listWindow.pageSize : pageSize;

  function resetCoverPicker() {
    coverFileRef.current = null;
    setCoverError("");
    if (coverInputRef.current) coverInputRef.current.value = "";
  }

  function editDraft(updater: (current: Draft) => Draft) {
    draftEditedRef.current = true;
    setDraft(updater);
  }

  function openCreate() {
    editRequestRef.current += 1;
    draftEditedRef.current = false;
    resetCoverPicker();
    setDraft(emptyDraft());
    setModalOpen(true);
  }

  function openEdit(item: PushNotification) {
    const requestId = ++editRequestRef.current;
    draftEditedRef.current = false;
    resetCoverPicker();
    setDraft(draftFromNotification(item, triggerCatalog));
    setModalOpen(true);
    const pathId = recordRef(item);
    if (!isApiConfigured() || !pathId) return;
    void notificationRulesApi
      .getById(pathId)
      .then((remote) => {
        if (requestId !== editRequestRef.current || draftEditedRef.current) {
          return;
        }
        const mapped = mapApiNotificationRule(remote, 0);
        setDraft((current) =>
          current.recordId === item.recordId
            ? draftFromNotification(
                { ...mapped, id: item.id, recordId: item.recordId },
                triggerCatalogRef.current,
              )
            : current,
        );
      })
      .catch((error) => {
        if (requestId !== editRequestRef.current) return;
        notifyApiError(error, "Failed to load notification details.");
      });
  }

  function closeModal() {
    if (pending) return;
    editRequestRef.current += 1;
    setModalOpen(false);
    setDraft(emptyDraft());
    resetCoverPicker();
  }

  const payload = useMemo(
    () => toPayload(draft, triggerCatalog, iconCatalog),
    [draft, triggerCatalog, iconCatalog],
  );
  const oneTimePayload = useMemo(
    () => toOneTimePayload(draft, iconCatalog),
    [draft, iconCatalog],
  );
  const recurringPayload = useMemo(
    () => toRecurringPayload(draft, iconCatalog),
    [draft, iconCatalog],
  );
  const canSave =
    dialogFieldsReady(draft) &&
    (draft.sourceKind === "schedule"
      ? draft.scheduleKind === "recurring"
        ? Boolean(recurringPayload)
        : Boolean(oneTimePayload)
      : Boolean(payload));

  function storeSavedRule(
    saved: ApiNotificationRule,
    match?: { id?: string; recordId?: string },
  ) {
    const mapped = mapApiNotificationRule(saved, 0);
    setItems((current) => {
      const index = current.findIndex(
        (item) =>
          (match?.recordId && item.recordId === match.recordId) ||
          (match?.id && item.id === match.id) ||
          (mapped.recordId && item.recordId === mapped.recordId),
      );
      if (index === -1) return [mapped, ...current];
      const previous = current[index];
      const next = current.slice();
      next[index] = {
        ...mapped,
        id: previous.id || mapped.id,
        recordId: previous.recordId ?? mapped.recordId,
      };
      return next;
    });
  }

  async function refreshRules() {
    setReloadKey((current) => current + 1);
  }

  async function removeNotification() {
    if (!draft.id || pending) return;
    setPending("remove");
    try {
      const pathId = recordRef({
        id: draft.id,
        recordId: draft.recordId,
      });
      if (!pathId) {
        throw new Error("This notification is not linked to a server record.");
      }
      await notificationRulesApi.remove(pathId);
      showSuccess("Notification removed.");
      setModalOpen(false);
      setDraft(emptyDraft());
      resetCoverPicker();
      try {
        await refreshRules();
      } catch (error) {
        notifyApiError(error, "Failed to refresh notifications.");
      }
    } catch (error) {
      notifyApiError(error, "Failed to delete notification.");
    } finally {
      setPending(null);
    }
  }

  async function save() {
    editRequestRef.current += 1;
    if (!canSave || pending) return;

    const savingSchedule = draft.sourceKind === "schedule";
    const savingRecurring =
      savingSchedule && draft.scheduleKind === "recurring";
    const savingOneTime = savingSchedule && draft.scheduleKind === "one_time";
    const nextRecurring = recurringPayload;
    const nextOneTime = oneTimePayload;
    const nextTrigger = payload;

    if (savingRecurring && !nextRecurring) return;
    if (savingOneTime && !nextOneTime) return;
    if (!savingSchedule && !nextTrigger) return;

    setPending("save");
    try {
      let coverUrl = draft.appDialogCoverUrl.trim();
      if (coverFileRef.current) {
        coverUrl = await uploadImage(coverFileRef.current);
        coverFileRef.current = null;
        setDraft((current) => ({ ...current, appDialogCoverUrl: coverUrl }));
      }
      const dialog = {
        ...appDialogPayload(draft),
        appDialogCoverUrl: coverUrl || null,
        ...zipTargetPayload(draft),
      };

      let saved: ApiNotificationRule;
      if (savingRecurring && nextRecurring) {
        if (draft.id) {
          const pathId = recordRef({
            id: draft.id,
            recordId: draft.recordId,
          });
          if (!pathId) {
            throw new Error(
              "This notification is not linked to a server record.",
            );
          }
          const updateBody: UpdateNotificationRulePayload = {
            header: nextRecurring.header,
            description: nextRecurring.description,
            weekday: nextRecurring.weekday,
            time: nextRecurring.time,
            iconUrl: nextRecurring.iconUrl,
            isRepeatable: true,
            mode: "weekly",
            ...dialog,
          };
          saved = await notificationRulesApi.update(pathId, updateBody);
        } else {
          saved = await notificationRulesApi.createRecurring({
            ...nextRecurring,
            ...dialog,
          });
        }
      } else if (savingOneTime && nextOneTime) {
        if (draft.id) {
          const pathId = recordRef({
            id: draft.id,
            recordId: draft.recordId,
          });
          if (!pathId) {
            throw new Error(
              "This notification is not linked to a server record.",
            );
          }
          const updateBody: UpdateNotificationRulePayload = {
            header: nextOneTime.header,
            description: nextOneTime.description,
            date: nextOneTime.date,
            time: nextOneTime.time,
            iconUrl: nextOneTime.iconUrl,
            isRepeatable: false,
            mode: "one_time",
            ...dialog,
          };
          saved = await notificationRulesApi.update(pathId, updateBody);
        } else {
          saved = await notificationRulesApi.createOneTime({
            ...nextOneTime,
            ...dialog,
          });
        }
      } else if (nextTrigger) {
        if (draft.id) {
          const pathId = recordRef({
            id: draft.id,
            recordId: draft.recordId,
          });
          if (!pathId) {
            throw new Error(
              "This notification is not linked to a server record.",
            );
          }
          saved = await notificationRulesApi.update(pathId, {
            ...nextTrigger,
            ...dialog,
          });
        } else {
          saved = await notificationRulesApi.create({
            ...nextTrigger,
            ...dialog,
          });
        }
      } else {
        throw new Error("Notification form is incomplete.");
      }
      storeSavedRule(saved, { id: draft.id, recordId: draft.recordId });
      showSuccess(draft.id ? "Notification updated." : "Notification created.");
      setModalOpen(false);
      setDraft(emptyDraft());
      resetCoverPicker();
      try {
        await refreshRules();
      } catch (error) {
        notifyApiError(error, "Failed to refresh notifications.");
      }
    } catch (error) {
      notifyApiError(
        error,
        draft.id
          ? "Failed to update notification."
          : "Failed to create notification.",
      );
    } finally {
      setPending(null);
    }
  }

  function applyTrigger(triggerKey: string) {
    const trigger = matchTrigger(triggerCatalog, triggerKey);
    const icon = trigger
      ? iconCatalog.find((item) => item.id === trigger.defaultIconId)
      : undefined;
    const allowed = trigger?.allowedTimings ?? ["before", "after"];
    editDraft((current) => ({
      ...current,
      triggerKey,
      header: trigger?.defaultTitle || current.header,
      description: trigger?.defaultBody || current.description,
      iconUrl: icon?.url || current.iconUrl,
      action: trigger?.action || current.action,
      httpMethod: trigger?.httpMethod || current.httpMethod,
      period:
        current.period && allowed.includes(current.period)
          ? current.period
          : "",
    }));
  }

  const selectedTrigger = matchTrigger(triggerCatalog, draft.triggerKey);
  const allowedTimings = selectedTrigger?.allowedTimings ?? ["before", "after"];
  const periodOptions: SelectOption[] = [
    { value: "", label: "Select" },
    ...(allowedTimings.includes("before")
      ? [{ value: "before", label: "Before" }]
      : []),
    ...(allowedTimings.includes("after")
      ? [{ value: "after", label: "After" }]
      : []),
  ];
  const triggerOptions: SelectOption[] = [
    { value: "", label: "Select", disabled: true },
    ...triggerCatalog
      .filter((trigger) => {
        const key = trigger.key.toLowerCase();
        const name = trigger.name.toLowerCase();
        // Schedule types are configured under Type → Schedule, not as triggers.
        return (
          !key.includes("one_time") &&
          !name.includes("one-time") &&
          !name.includes("weekly scheduled")
        );
      })
      .map((trigger) => ({
        value: trigger.key,
        label: trigger.name,
      })),
    ...(draft.triggerKey &&
    !triggerCatalog.some((trigger) => trigger.key === draft.triggerKey)
      ? [{ value: draft.triggerKey, label: draft.triggerKey }]
      : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Push Notifications"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search ID, name"
            />

            <Select
              value={triggerFilter}
              onChange={setTriggerFilter}
              aria-label="All Triggers"
              className="w-[220px]"
              options={[
                { value: "", label: "All Triggers" },
                ...triggers.map((trigger) => ({
                  value: trigger,
                  label: trigger,
                })),
              ]}
            />

            {canCreateNotification ? (
              <Button
                variant="primary"
                onClick={openCreate}
                className="ml-auto"
              >
                <Plus size={14} />
                Add Push Notification
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        {loading ? (
          <AppLoader variant="table" label="Loading notifications" />
        ) : (
          <ScrollTable fill minWidth={1240}>
            <div
              className={cn(
                NOTIFICATION_COLUMNS,
                TABLE_HEADER,
                PINNED_HEADER,
                "h-10 border-b border-[#00000014] px-4",
              )}
            >
              <div>ID</div>
              <div>Data Trigger</div>
              <div>Period</div>
              <div>Last Sent At</div>
              <div>Header / Subject Line</div>
              <div>Content Body</div>
              <div aria-hidden />
            </div>
            {visibleRows.map((item, index) => {
              const isLast = index === visibleRows.length - 1;
              return (
                <div
                  key={item.recordId ?? item.id}
                  className={cn(
                    NOTIFICATION_COLUMNS,
                    "px-4 py-3.5",
                    !isLast && "border-b border-[#00000014]",
                  )}
                >
                  <div className="min-w-0 overflow-hidden">
                    <IdPill>{item.id}</IdPill>
                  </div>
                  <div className="min-w-0 truncate text-[13px] text-[#111118]">
                    {dataTriggerLabel(item)}
                  </div>
                  <div className="min-w-0 truncate text-[13px] text-[#111118]">
                    {item.isWeekly
                      ? formatWeeklySchedule(item.weekday, item.scheduledFor)
                      : item.isOneTime
                        ? `${formatScheduledFor(item.scheduledFor)}${
                            item.isSent ? " · Sent" : ""
                          }`
                        : formatPeriod(
                            item.timing,
                            item.scheduleDelay,
                            item.scheduleUnit,
                          )}
                  </div>
                  <div
                    className="min-w-0 truncate text-[13px] text-[#111118]"
                    title={
                      item.lastSentAt
                        ? formatLastSentAt(item.lastSentAt)
                        : undefined
                    }
                  >
                    {formatLastSentAt(item.lastSentAt)}
                  </div>
                  <div className="min-w-0 truncate text-[13px] text-[#111118]">
                    {item.title}
                  </div>
                  <div className="min-w-0 text-[13px] leading-5 text-[#111118]">
                    {item.body}
                  </div>
                  {canEditNotification || canDeleteNotification ? (
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="justify-self-end text-[13px] font-medium whitespace-nowrap"
                      style={{ color: LINK_BLUE }}
                    >
                      Edit
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
            {!filtered.length ? (
              <div className="px-4 py-12 text-center text-[13px] text-[#8A8A8A]">
                No push notifications found
              </div>
            ) : null}
          </ScrollTable>
        )}
        {!loading ? (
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
        ) : null}
      </div>

      <Modal
        open={modalOpen}
        title={draft.id ? "Edit Notification" : "Create Notification"}
        onClose={closeModal}
        size="md"
        footer={
          <div className="flex w-full items-center justify-between gap-4">
            {draft.id && canDeleteNotification ? (
              <button
                type="button"
                onClick={() => void removeNotification()}
                disabled={pending !== null}
                aria-busy={pending === "remove"}
                className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[#111118] underline disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pending === "remove" ? <ButtonSpinner /> : null}
                Remove Notification
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                onClick={closeModal}
                disabled={pending !== null}
              >
                Cancel
              </Button>
              <Button
                variant="dark"
                disabled={
                  !canSave ||
                  pending === "remove" ||
                  (draft.id ? !canEditNotification : !canCreateNotification)
                }
                loading={pending === "save"}
                onClick={() => void save()}
              >
                Save
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          <div>
            <p className={FIELD_LABEL}>Type</p>
            <Select
              value={draft.sourceKind}
              onChange={(value) => {
                editDraft((current) => ({
                  ...current,
                  sourceKind: value === "schedule" ? "schedule" : "trigger",
                }));
              }}
              aria-label="Type"
              options={SOURCE_OPTIONS}
              size="md"
            />
          </div>

          {draft.sourceKind === "trigger" ? (
            <>
              <div>
                <p className={FIELD_LABEL}>Select Action (Trigger)</p>
                <Select
                  value={draft.triggerKey}
                  onChange={applyTrigger}
                  placeholder="Select"
                  aria-label="Select Action (Trigger)"
                  options={triggerOptions}
                  size="md"
                />
              </div>

              <div>
                <div className="grid grid-cols-4 gap-3">
                  <div>
                    <label className={FIELD_LABEL}>Period</label>
                    <Select
                      value={draft.period}
                      onChange={(value) =>
                        editDraft((current) => ({
                          ...current,
                          period:
                            value === "before" || value === "after"
                              ? value
                              : "",
                        }))
                      }
                      placeholder="Select"
                      aria-label="Period"
                      options={periodOptions}
                      size="md"
                    />
                  </div>
                  <div>
                    <label className={FIELD_LABEL}>Day</label>
                    <Select
                      value={draft.days}
                      onChange={(value) =>
                        editDraft((current) => ({ ...current, days: value }))
                      }
                      placeholder="Select"
                      aria-label="Day"
                      options={countOptions(30, draft.days)}
                      size="md"
                    />
                  </div>
                  <div>
                    <label className={FIELD_LABEL}>Hours</label>
                    <Select
                      value={draft.hours}
                      onChange={(value) =>
                        editDraft((current) => ({ ...current, hours: value }))
                      }
                      placeholder="Select"
                      aria-label="Hours"
                      options={countOptions(23, draft.hours)}
                      size="md"
                    />
                  </div>
                  <div>
                    <label className={FIELD_LABEL}>Min</label>
                    <Select
                      value={draft.minutes}
                      onChange={(value) =>
                        editDraft((current) => ({ ...current, minutes: value }))
                      }
                      placeholder="Select"
                      aria-label="Min"
                      options={countOptions(59, draft.minutes)}
                      size="md"
                    />
                  </div>
                </div>
                <p className="mt-3 text-[13px] leading-5 text-[#6B7180]">
                  If time period not selected then notification will be when
                  action happens.
                </p>
              </div>
            </>
          ) : (
            <>
              <div>
                <p className={FIELD_LABEL}>Schedule</p>
                <Select
                  value={draft.scheduleKind}
                  onChange={(value) => {
                    editDraft((current) => ({
                      ...current,
                      scheduleKind:
                        value === "recurring" ? "recurring" : "one_time",
                    }));
                  }}
                  aria-label="Schedule"
                  options={SCHEDULE_KIND_OPTIONS}
                  size="md"
                />
              </div>

              {draft.scheduleKind === "recurring" ? (
                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={FIELD_LABEL}>Day</label>
                      <Select
                        value={draft.weekday}
                        onChange={(weekday) =>
                          editDraft((current) => ({ ...current, weekday }))
                        }
                        placeholder="Select"
                        aria-label="Weekday"
                        options={[
                          { value: "", label: "Select", disabled: true },
                          ...WEEKDAY_OPTIONS,
                        ]}
                        size="md"
                      />
                    </div>
                    <div>
                      <label
                        className={FIELD_LABEL}
                        htmlFor="notification-time"
                      >
                        Time (ET)
                      </label>
                      <Input
                        id="notification-time"
                        type="time"
                        value={draft.time}
                        onChange={(event) =>
                          editDraft((current) => ({
                            ...current,
                            time: event.target.value,
                          }))
                        }
                        aria-label="Time (ET)"
                        className="w-full"
                      />
                    </div>
                  </div>
                  <p className="mt-3 text-[13px] leading-5 text-[#6B7180]">
                    Sends every week on this day and Eastern time to all active
                    customers.
                  </p>
                </div>
              ) : (
                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={FIELD_LABEL}>Date</label>
                      <DatePicker
                        value={draft.date}
                        onChange={(date) =>
                          editDraft((current) => ({ ...current, date }))
                        }
                        aria-label="Date"
                        placeholder="Select date"
                      />
                    </div>
                    <div>
                      <label
                        className={FIELD_LABEL}
                        htmlFor="notification-one-time"
                      >
                        Time (ET)
                      </label>
                      <Input
                        id="notification-one-time"
                        type="time"
                        value={draft.time}
                        onChange={(event) =>
                          editDraft((current) => ({
                            ...current,
                            time: event.target.value,
                          }))
                        }
                        aria-label="Time (ET)"
                        className="w-full"
                      />
                    </div>
                  </div>
                  <p className="mt-3 text-[13px] leading-5 text-[#6B7180]">
                    Sends once at this Eastern date and time, then never
                    repeats.
                    {draft.isSent
                      ? " This notification has already been sent."
                      : ""}
                  </p>
                </div>
              )}
            </>
          )}

          <div>
            <label className={FIELD_LABEL} htmlFor="notification-header">
              Header
            </label>
            <Input
              id="notification-header"
              value={draft.header}
              maxLength={255}
              onChange={(event) =>
                editDraft((current) => ({
                  ...current,
                  header: event.target.value,
                }))
              }
              aria-label="Header"
              className="w-full"
            />
            <p className={FIELD_HINT}>25-40 letters</p>
          </div>

          <div>
            <label className={FIELD_LABEL} htmlFor="notification-description">
              Description
            </label>
            <Textarea
              id="notification-description"
              value={draft.description}
              onChange={(event) =>
                editDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              rows={3}
              aria-label="Description"
              className="min-h-[88px] rounded-[9.38px] border-[#00000014] text-[13px]"
            />
            <p className={FIELD_HINT}>80-120 characters</p>
          </div>

          <IconPicker
            icons={iconCatalog}
            value={draft.iconUrl}
            onChange={(iconUrl) =>
              editDraft((current) => ({ ...current, iconUrl }))
            }
          />

          <div className="border-t border-[#00000014] pt-5">
            <p className="mb-3 text-[16px] font-semibold text-[#111118]">
              Add App Dialog
            </p>
            <Checkbox
              id="notification-app-dialog-visible"
              label="Make visible"
              checked={draft.appDialogVisible}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  appDialogVisible: event.target.checked,
                }))
              }
            />

            <div className="mt-5">
              <label
                className={FIELD_LABEL}
                htmlFor="notification-dialog-headline"
              >
                Dialog Headline
              </label>
              <Input
                id="notification-dialog-headline"
                value={draft.appDialogHeadline}
                maxLength={40}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    appDialogHeadline: event.target.value,
                  }))
                }
                aria-label="Dialog Headline"
                className="w-full"
              />
              <p className={FIELD_HINT}>25-40 letters</p>
            </div>

            <div className="mt-5">
              <label className={FIELD_LABEL} htmlFor="notification-dialog-body">
                Body text
              </label>
              <Textarea
                id="notification-dialog-body"
                value={draft.appDialogBody}
                maxLength={220}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    appDialogBody: event.target.value,
                  }))
                }
                rows={3}
                aria-label="Body text"
                className="min-h-[88px] rounded-[9.38px] border-[#00000014] text-[13px]"
              />
              <p className={FIELD_HINT}>220 characters</p>
            </div>

            <div className="mt-5">
              <p className={FIELD_LABEL}>Cover Image</p>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="flex h-[88px] w-[120px] shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-dashed border-[#00000014] bg-[#FAFAF8] text-[12px] text-[#8A8A8A]"
                >
                  {draft.appDialogCoverUrl ? (
                    <img
                      src={draft.appDialogCoverUrl}
                      alt="Cover"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    "Upload Image"
                  )}
                </button>
                <Button
                  variant="dark"
                  onClick={() => coverInputRef.current?.click()}
                >
                  <Upload size={14} strokeWidth={1.75} />
                  Upload
                </Button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (!isUploadableImage(file)) {
                      setCoverError("Upload a JPEG, PNG, or WebP image.");
                      return;
                    }
                    setCoverError("");
                    coverFileRef.current = file;
                    setDraft((current) => ({
                      ...current,
                      appDialogCoverUrl: URL.createObjectURL(file),
                    }));
                  }}
                />
              </div>
              {draft.appDialogCoverUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    coverFileRef.current = null;
                    setCoverError("");
                    setDraft((current) => ({
                      ...current,
                      appDialogCoverUrl: "",
                    }));
                  }}
                  className="mt-2 cursor-pointer text-[13px] font-medium text-[#3B7DC4] hover:underline"
                >
                  Remove image
                </button>
              ) : null}
              {coverError ? (
                <p className="mt-2 text-[12px] text-[#E25B5B]">{coverError}</p>
              ) : null}
            </div>
          </div>

          <div className="border-t border-[#00000014] pt-5">
            <p className={FIELD_LABEL}>Zip Code</p>
            <Select
              value={ZIP_TARGETING_API_READY ? draft.zipCode : ""}
              onChange={(zipCode) =>
                editDraft((current) => ({ ...current, zipCode }))
              }
              aria-label="Zip code"
              options={zipOptions}
              size="md"
            />
            {ZIP_TARGETING_API_READY ? null : (
              <p className="mt-1 text-[12px] text-[#8A8A8A]">
                Sends to all zip codes. Choosing one zip code needs API support,
                which is not live yet.
              </p>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
