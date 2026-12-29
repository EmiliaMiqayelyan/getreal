import type { Distributor } from "@/types/distributor";

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export const CALENDAR_WEEKDAY_HEADERS = [
  "Su",
  "Mo",
  "Tu",
  "We",
  "Th",
  "Fr",
  "Sa",
];

export function toDeliveryDateId(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * `YYYY-MM-DD`, or the same day stored as midnight UTC (`2026-08-20T00:00:00.000Z`).
 * Both mean a calendar day, not an instant: parsing them with `new Date()` lands on
 * the previous day anywhere west of UTC.
 */
const CALENDAR_DAY_VALUE =
  /^(\d{4}-\d{2}-\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00))?$/;

/** The `YYYY-MM-DD` part when `value` is a calendar day (see above), else null. */
export function calendarDayPart(value?: string | null): string | null {
  const match = CALENDAR_DAY_VALUE.exec(value?.trim() ?? "");
  return match ? match[1]! : null;
}

/**
 * Parse an API date. Calendar days become local midnight of that day; real
 * timestamps are parsed as instants. Returns null when unparseable.
 */
export function parseApiDate(value?: string | null): Date | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const day = calendarDayPart(trimmed);
  if (day) return parseDeliveryDateId(day);
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Calendar-day id for an API timestamp or `YYYY-MM-DD` value. Date-only strings stay on that day. */
export function deliveryDateIdFromValue(value?: string | null) {
  const parsed = parseApiDate(value);
  return parsed ? toDeliveryDateId(parsed) : "";
}

export function parseDeliveryDateId(id: string) {
  const [year, month, day] = id.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function formatDeliveryChipLabel(date: Date) {
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function formatCalendarMonth(date: Date) {
  return date.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

/** Label for a delivery day chosen in the admin calendar. No invented time window. */
export function formatExpectedDelivery(deliveryDate: Date) {
  if (Number.isNaN(deliveryDate.getTime())) return "N/A";
  return deliveryDate.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatTodayLabel(date = new Date()) {
  const formatted = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return `Today, ${formatted}`;
}

function distributorsForFilter(
  distributors: Distributor[],
  distributorName?: string,
) {
  const normalized = distributorName?.trim();
  if (!normalized) return distributors;

  const matches = distributors.filter(
    (entry) =>
      entry.name === normalized ||
      entry.name.includes(normalized) ||
      normalized.includes(entry.name),
  );
  return matches.length > 0 ? matches : distributors;
}

/** JavaScript weekday indices (0 = Sun) where at least one distributor delivers. */
export function getDeliveryWeekdayIndices(
  distributors: Distributor[],
  distributorName?: string,
) {
  const scoped = distributorsForFilter(distributors, distributorName);
  const indices = new Set<number>();

  for (const distributor of scoped) {
    for (const slot of distributor.deliveryDays ?? []) {
      const index = WEEKDAY_TO_INDEX[slot.day];
      if (index !== undefined) indices.add(index);
    }
  }

  return indices;
}

export function isDeliveryWeekday(date: Date, deliveryWeekdays: Set<number>) {
  return deliveryWeekdays.has(date.getDay());
}

export function startOfLocalDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

/** Customer and distributor order chips are weekly Wednesdays (JS weekday 3). */
export const WEDNESDAY_WEEKDAYS = new Set([3]);

/** Customer deliveries can land on Monday or Wednesday. */
export const CUSTOMER_DELIVERY_WEEKDAYS = new Set([1, 3]);

export function isWednesdayDateId(dateId: string) {
  const date = parseDeliveryDateId(dateId);
  return date != null && date.getDay() === 3;
}

/** Today when it is Wednesday, otherwise the next Wednesday. */
export function upcomingWednesday(from = new Date()) {
  const date = startOfLocalDay(from);
  const delta = (3 - date.getDay() + 7) % 7;
  date.setDate(date.getDate() + delta);
  return date;
}

/** Wednesday chip for a delivery day: that day if Wednesday, otherwise the next one. */
export function deliveryWeekId(dayId: string) {
  const day = dayId ? parseDeliveryDateId(dayId) : null;
  return day ? toDeliveryDateId(upcomingWednesday(day)) : dayId;
}

export function isCustomerDeliveryDateId(
  dateId: string,
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
) {
  const date = parseDeliveryDateId(dateId);
  return date != null && weekdays.has(date.getDay());
}

/** Today when it is a customer delivery day, otherwise the next Monday or Wednesday. */
export function upcomingCustomerDeliveryDate(
  from = new Date(),
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
) {
  const date = startOfLocalDay(from);
  for (let offset = 0; offset < 7; offset += 1) {
    if (weekdays.has(date.getDay())) return date;
    date.setDate(date.getDate() + 1);
  }
  return date;
}

/** Keep a customer delivery day; otherwise snap forward to the next one. */
export function customerDeliveryDateId(
  dayId: string,
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
) {
  const day = dayId ? parseDeliveryDateId(dayId) : null;
  if (!day) return dayId;
  if (weekdays.has(day.getDay())) return toDeliveryDateId(day);
  return toDeliveryDateId(upcomingCustomerDeliveryDate(day, weekdays));
}

export function shiftCustomerDeliveryDateId(
  dateId: string,
  delta: number,
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
) {
  const date = parseDeliveryDateId(dateId) ?? startOfLocalDay(new Date());
  const step = delta < 0 ? -1 : 1;
  let remaining = Math.abs(delta);
  while (remaining > 0) {
    date.setDate(date.getDate() + step);
    if (weekdays.has(date.getDay())) remaining -= 1;
  }
  return toDeliveryDateId(date);
}

export function previousCustomerDeliveryDateId(
  dateId: string,
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
) {
  return shiftCustomerDeliveryDateId(dateId, -1, weekdays);
}

/** Consecutive customer delivery-day chips starting at `startDateId`. */
export function customerDeliveryChips(
  startDateId: string,
  length: number,
  counts: ReadonlyMap<string, number> = new Map(),
  weekdays: Set<number> = CUSTOMER_DELIVERY_WEEKDAYS,
): WednesdayOrderChip[] {
  const chips: WednesdayOrderChip[] = [];
  let cursor = customerDeliveryDateId(startDateId, weekdays);
  for (let index = 0; index < length; index += 1) {
    const date = parseDeliveryDateId(cursor);
    chips.push({
      id: cursor,
      label: date ? formatDeliveryChipLabel(date) : cursor,
      count: counts.get(cursor) ?? 0,
    });
    cursor = shiftCustomerDeliveryDateId(cursor, 1, weekdays);
  }
  return chips;
}

export type WednesdayOrderChip = {
  id: string;
  label: string;
  count: number;
};

/** Move a calendar-day id by `days`. Invalid ids start from `fallback`. */
export function shiftDateId(
  dateId: string,
  days: number,
  fallback = new Date(),
) {
  const date = parseDeliveryDateId(dateId) ?? startOfLocalDay(fallback);
  date.setDate(date.getDate() + days);
  return toDeliveryDateId(date);
}

/**
 * First weekly chip on the same weekday as `dateId` that is still today or later.
 * A Wednesday id stays on Wednesday, so Monday maps to the coming Wednesday
 * and Friday maps to the next one.
 */
export function earliestCurrentChipId(dateId: string, from = new Date()) {
  const today = startOfLocalDay(from);
  const anchor = parseDeliveryDateId(dateId) ?? today;
  const delta = (anchor.getDay() - today.getDay() + 7) % 7;
  const earliest = new Date(today);
  earliest.setDate(today.getDate() + delta);
  return toDeliveryDateId(earliest);
}

/** How far carousel chips may go before the current delivery week. */
export const CAROUSEL_PAST_WEEKS = 3;

/** Earliest weekly chip reachable on carousels: current week minus 3 weeks. */
export function earliestCarouselChipId(dateId: string, from = new Date()) {
  return shiftDateId(
    earliestCurrentChipId(dateId, from),
    -CAROUSEL_PAST_WEEKS * 7,
    from,
  );
}

/** Move a weekly chip by `deltaWeeks`, never earlier than 3 weeks before the current week. */
export function shiftCurrentWeekId(
  dateId: string,
  deltaWeeks: number,
  from = new Date(),
) {
  const next = shiftDateId(dateId, deltaWeeks * 7, from);
  const floor = earliestCarouselChipId(dateId, from);
  return next < floor ? floor : next;
}

/** `length` consecutive weekly chips starting at `startDateId`. */
export function weekChips(
  startDateId: string,
  length: number,
  counts: ReadonlyMap<string, number> = new Map(),
): WednesdayOrderChip[] {
  return Array.from({ length }, (_, index) => {
    const id = shiftDateId(startDateId, index * 7);
    const date = parseDeliveryDateId(id);
    return {
      id,
      label: date ? formatDeliveryChipLabel(date) : id,
      count: counts.get(id) ?? 0,
    };
  });
}

/** Whole weeks from `fromId` to `toId`; null when either id is invalid or they fall on different weekdays. */
export function weeksBetween(fromId: string, toId: string) {
  const from = parseDeliveryDateId(fromId);
  const to = parseDeliveryDateId(toId);
  if (!from || !to) return null;
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  return days % 7 === 0 ? days / 7 : null;
}

/** Today, otherwise the next chip. Past chips are skipped. */
export function pickDefaultDeliveryChipId(
  chips: { id: string }[],
  from = new Date(),
) {
  if (chips.length === 0) return "";
  const today = toDeliveryDateId(from);
  return chips.find((chip) => chip.id >= today)?.id ?? "";
}

/** Delivery days from today through the next several months. */
export function getUpcomingDeliveryDates(
  deliveryWeekdays: Set<number>,
  from = new Date(),
  horizonDays = 180,
) {
  const start = startOfLocalDay(from);
  const end = new Date(start);
  end.setDate(end.getDate() + horizonDays);
  return getDeliveryDatesInRange(start, end, deliveryWeekdays);
}

export function getDeliveryDatesInRange(
  start: Date,
  end: Date,
  deliveryWeekdays: Set<number>,
) {
  const dates: Date[] = [];
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);

  const endTime = end.getTime();
  while (cursor.getTime() <= endTime) {
    if (isDeliveryWeekday(cursor, deliveryWeekdays)) {
      dates.push(new Date(cursor));
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return dates;
}

export function getMonthGridCells(year: number, month: number) {
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [];

  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);

  return cells;
}
