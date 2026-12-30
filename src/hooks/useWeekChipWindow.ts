import { useEffect, useMemo, useState } from "react";

import { DATE_CHIP_WIDTH } from "@/components/shared/DeliveryDateChip";
import {
  customerDeliveryChips,
  customerDeliveryDateId,
  earliestCarouselChipId,
  shiftCustomerDeliveryDateId,
  shiftDateId,
  weekChips,
  weeksBetween,
} from "@/utils/deliveryCalendar";

const INITIAL_CAPACITY = 3;

function centeredStart(activeDateId: string, capacity: number) {
  return shiftDateId(activeDateId, -Math.floor((capacity - 1) / 2) * 7);
}

function nextStart(start: string, activeDateId: string, capacity: number) {
  const offset = weeksBetween(start, activeDateId);
  if (offset == null) return centeredStart(activeDateId, capacity);
  if (offset >= 0 && offset < capacity) return start;
  if (offset === -1) return activeDateId;
  if (offset === capacity) return shiftDateId(start, 7);
  return centeredStart(activeDateId, capacity);
}

function centeredDeliveryStart(
  activeDateId: string,
  capacity: number,
  weekdays: Set<number>,
) {
  return shiftCustomerDeliveryDateId(
    customerDeliveryDateId(activeDateId, weekdays),
    -Math.floor((capacity - 1) / 2),
    weekdays,
  );
}

function nextDeliveryStart(
  start: string,
  activeDateId: string,
  capacity: number,
  weekdays: Set<number>,
) {
  const visible = customerDeliveryChips(
    start,
    capacity,
    new Map(),
    weekdays,
  ).map((chip) => chip.id);
  if (visible.includes(activeDateId)) return start;
  return centeredDeliveryStart(activeDateId, capacity, weekdays);
}

/**
 * Weekly date chips that fill the row they render in, up to the nav buttons.
 * Chips may go back 3 weeks from the current week; older dates are left out.
 * Attach `chipRowRef` to the chip scroll container. The window holds still while the
 * active week is visible, slides one week when it steps past an edge, and recenters on jumps.
 * Pass `weekdays` with more than one day to show each customer delivery date.
 */
export function useWeekChipWindow(
  activeDateId: string,
  counts: ReadonlyMap<string, number>,
  weekdays?: Set<number>,
) {
  const multiDay = Boolean(weekdays && weekdays.size > 1);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [capacity, setCapacity] = useState(INITIAL_CAPACITY);
  const [range, setRange] = useState(() => ({
    start: multiDay
      ? centeredDeliveryStart(activeDateId, INITIAL_CAPACITY, weekdays!)
      : centeredStart(activeDateId, INITIAL_CAPACITY),
    capacity: INITIAL_CAPACITY,
  }));

  useEffect(() => {
    if (!row) return;
    const element = row;
    function measure() {
      const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
      const fit = Math.floor(
        (element.clientWidth + gap) / (DATE_CHIP_WIDTH + gap),
      );
      setCapacity(Math.max(1, fit));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [row]);

  const floor = earliestCarouselChipId(activeDateId);
  const unclamped = multiDay
    ? range.capacity === capacity
      ? nextDeliveryStart(range.start, activeDateId, capacity, weekdays!)
      : centeredDeliveryStart(activeDateId, capacity, weekdays!)
    : range.capacity === capacity
      ? nextStart(range.start, activeDateId, capacity)
      : centeredStart(activeDateId, capacity);
  const start = floor != null && unclamped < floor ? floor : unclamped;
  if (start !== range.start || capacity !== range.capacity) {
    setRange({ start, capacity });
  }

  const chips = useMemo(
    () =>
      multiDay
        ? customerDeliveryChips(start, capacity, counts, weekdays)
        : weekChips(start, capacity, counts),
    [capacity, counts, multiDay, start, weekdays],
  );

  return { chipRowRef: setRow, chips };
}
