import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import { cn } from "@/utils/cn";

function DragHandle() {
  return (
    <span
      className="inline-flex h-4 shrink-0 flex-col items-center justify-center gap-[2px] leading-none text-[#D8D8D2]"
      aria-hidden
    >
      <span className="block h-[2px] w-[8px] rounded-full bg-current" />
      <span className="block h-[2px] w-[8px] rounded-full bg-current" />
    </span>
  );
}

type CategoryDragSession = {
  id: string;
  pointerId: number;
  offsetX: number;
  widths: Record<string, number>;
};

function moveItem(ids: string[], id: string, toIndex: number) {
  const fromIndex = ids.indexOf(id);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return ids;
  const next = ids.filter((item) => item !== id);
  next.splice(Math.min(toIndex, next.length), 0, id);
  return next;
}

function slotWidths(ids: string[], nodes: Map<string, HTMLElement>) {
  const widths: Record<string, number> = {};
  for (const id of ids) {
    widths[id] = nodes.get(id)?.offsetWidth ?? 0;
  }
  return widths;
}

function shiftsForHorizontal(
  sourceIds: string[],
  visualIds: string[],
  widths: Record<string, number>,
) {
  const sourceLeft = new Map<string, number>();
  let sourceX = 0;
  for (const id of sourceIds) {
    sourceLeft.set(id, sourceX);
    sourceX += widths[id] ?? 0;
  }

  const visualLeft = new Map<string, number>();
  let visualX = 0;
  for (const id of visualIds) {
    visualLeft.set(id, visualX);
    visualX += widths[id] ?? 0;
  }

  const shifts: Record<string, number> = {};
  for (const id of sourceIds) {
    shifts[id] = (visualLeft.get(id) ?? 0) - (sourceLeft.get(id) ?? 0);
  }
  return shifts;
}

function dropIndexForPointerX(
  clientX: number,
  visualIds: string[],
  draggedId: string,
  widths: Record<string, number>,
  listLeft: number,
  offsetX: number,
) {
  const draggedWidth = widths[draggedId] ?? 0;
  const probe = clientX - offsetX + draggedWidth / 2;
  const currentIndex = visualIds.indexOf(draggedId);
  let x = listLeft;
  let target = Math.max(0, visualIds.length - 1);

  for (let index = 0; index < visualIds.length; index += 1) {
    const width = widths[visualIds[index]] ?? 0;
    if (probe <= x + width / 2) {
      target = index;
      break;
    }
    x += width;
  }

  if (currentIndex < 0 || target === currentIndex) return target;

  let currentLeft = listLeft;
  for (let index = 0; index < currentIndex; index += 1) {
    currentLeft += widths[visualIds[index]] ?? 0;
  }

  if (target > currentIndex && probe < currentLeft + draggedWidth + 6) {
    return currentIndex;
  }
  if (target < currentIndex && probe > currentLeft - 6) return currentIndex;
  return target;
}

function findHorizontalScrollParent(element: HTMLElement | null) {
  let node = element?.parentElement ?? null;
  while (node) {
    const style = getComputedStyle(node);
    const overflow = `${style.overflowX} ${style.overflow}`;
    if (
      /(auto|scroll)/.test(overflow) &&
      node.scrollWidth > node.clientWidth + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * Category tab strip with optional horizontal drag-and-drop (grip handle per tab).
 * Uses pointer capture, live preview shifts, ghost pill, Escape to cancel, and edge auto-scroll.
 */
type DraggableCategoryTabsProps = {
  categories: string[];
  value: string;
  onChange: (id: string) => void;
  onReorder: (orderedNames: string[]) => void;
  canReorder?: boolean;
  allLabel?: string;
  "aria-label"?: string;
};

export function DraggableCategoryTabs({
  categories,
  value,
  onChange,
  onReorder,
  canReorder = false,
  allLabel = "All",
  "aria-label": ariaLabel = "Product categories",
}: DraggableCategoryTabsProps) {
  const [session, setSession] = useState<CategoryDragSession | null>(null);
  const [previewIds, setPreviewIds] = useState<string[] | null>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<CategoryDragSession | null>(null);
  const previewRef = useRef<string[] | null>(null);
  const sourceIdsRef = useRef<string[]>([]);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const onReorderRef = useRef(onReorder);
  const finishDragRef = useRef<(commit: boolean) => void>(() => {});
  const placeGhostRef = useRef<() => void>(() => {});
  const syncDropTargetRef = useRef<(clientX: number) => void>(() => {});
  const stopDragListenersRef = useRef<(() => void) | null>(null);

  const sourceIds = categories;
  const sortable = canReorder && categories.length > 1;
  const shifts = useMemo(
    () =>
      session
        ? shiftsForHorizontal(
            sourceIds,
            previewIds ?? sourceIds,
            session.widths,
          )
        : {},
    [previewIds, session, sourceIds],
  );

  sourceIdsRef.current = sourceIds;
  previewRef.current = previewIds ?? sourceIds;
  onReorderRef.current = onReorder;
  sessionRef.current = session;

  placeGhostRef.current = () => {
    const current = sessionRef.current;
    const node = ghostRef.current;
    const pointer = pointerRef.current;
    if (!current || !node || !pointer) return;
    const tab = tabRefs.current.get(current.id);
    const rect = tab?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    node.style.width = `${tab?.offsetWidth ?? 0}px`;
    node.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  };

  syncDropTargetRef.current = (clientX: number) => {
    const current = sessionRef.current;
    if (!current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      const bounds = scroller.getBoundingClientRect();
      const edge = 56;
      const maxStep = 14;
      if (clientX < bounds.left + edge) {
        const intensity = (bounds.left + edge - clientX) / edge;
        scroller.scrollLeft -= Math.ceil(maxStep * intensity);
      } else if (clientX > bounds.right - edge) {
        const intensity = (clientX - (bounds.right - edge)) / edge;
        scroller.scrollLeft += Math.ceil(maxStep * intensity);
      }
    }

    const visualIds = previewRef.current ?? sourceIdsRef.current;
    const listLeft = markerRef.current?.getBoundingClientRect().left ?? 0;
    const index = dropIndexForPointerX(
      clientX,
      visualIds,
      current.id,
      current.widths,
      listLeft,
      current.offsetX,
    );
    const next = moveItem(visualIds, current.id, index);
    if (next === visualIds) return;
    previewRef.current = next;
    setPreviewIds(next);
  };

  finishDragRef.current = (commit: boolean) => {
    const current = sessionRef.current;
    if (!current) return;
    const order = previewRef.current ?? sourceIdsRef.current;
    const source = sourceIdsRef.current;
    stopDragListenersRef.current?.();
    stopDragListenersRef.current = null;
    sessionRef.current = null;
    pointerRef.current = null;
    setSession(null);
    setPreviewIds(null);
    if (!commit) return;
    if (order.join("\0") === source.join("\0")) return;
    onReorderRef.current(order);
  };

  useLayoutEffect(() => {
    if (!session) return;
    placeGhostRef.current();
  }, [previewIds, session]);

  useEffect(() => {
    return () => {
      stopDragListenersRef.current?.();
      stopDragListenersRef.current = null;
    };
  }, []);

  function startDrag(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || !sortable) return;
    event.preventDefault();
    event.stopPropagation();
    const tabEl = tabRefs.current.get(id);
    const listEl = listRef.current;
    if (!tabEl || !listEl) return;

    const rect = tabEl.getBoundingClientRect();
    const nextSession: CategoryDragSession = {
      id,
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      widths: slotWidths(sourceIds, tabRefs.current),
    };
    sessionRef.current = nextSession;
    previewRef.current = sourceIds;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    scrollerRef.current = findHorizontalScrollParent(listEl);

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }

    stopDragListenersRef.current?.();
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    function onMove(pointerEvent: PointerEvent) {
      const active = sessionRef.current;
      if (!active || pointerEvent.pointerId !== active.pointerId) return;
      pointerRef.current = {
        x: pointerEvent.clientX,
        y: pointerEvent.clientY,
      };
      placeGhostRef.current();
      syncDropTargetRef.current(pointerEvent.clientX);
    }

    function onUp(pointerEvent: PointerEvent) {
      const active = sessionRef.current;
      if (!active || pointerEvent.pointerId !== active.pointerId) return;
      finishDragRef.current(pointerEvent.type !== "pointercancel");
    }

    function onKey(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") finishDragRef.current(false);
    }

    let frame = 0;
    const tick = () => {
      if (!sessionRef.current || !pointerRef.current) return;
      placeGhostRef.current();
      syncDropTargetRef.current(pointerRef.current.x);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    stopDragListenersRef.current = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };

    setPreviewIds(sourceIds);
    setSession(nextSession);
  }

  const visualOrder = previewIds ?? categories;
  const draggedLabel = session?.id;

  return (
    <>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="border-border box-border flex h-9 w-full shrink-0 justify-start overflow-x-auto overflow-y-hidden border-b bg-white px-4 md:px-7"
      >
        <button
          type="button"
          role="tab"
          aria-selected={value === allLabel}
          onClick={() => onChange(allLabel)}
          className={cn(
            "relative flex h-full min-w-[77px] shrink-0 cursor-pointer items-center justify-center px-4 pb-2 text-[13px] font-medium transition-colors",
            value === allLabel
              ? "text-foreground"
              : "text-muted hover:text-foreground",
          )}
        >
          {allLabel}
          {value === allLabel ? (
            <span
              className="absolute inset-x-0 -bottom-px h-[3px] bg-[#F57850]"
              aria-hidden
            />
          ) : null}
        </button>

        <div ref={markerRef} className="h-0 w-0 shrink-0" />
        <div ref={listRef} className="flex min-w-0 shrink-0 items-stretch">
          {visualOrder.map((name) => {
            const active = value === name;
            const isDragging = session?.id === name;
            const dragActive = Boolean(session);
            return (
              <div
                key={name}
                ref={(node) => {
                  if (node) tabRefs.current.set(name, node);
                  else tabRefs.current.delete(name);
                }}
                className={cn(
                  "relative shrink-0",
                  dragActive &&
                    "z-[1] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none",
                  isDragging && "z-[3]",
                )}
                style={
                  dragActive
                    ? {
                        transform: `translate3d(${shifts[name] ?? 0}px, 0, 0)`,
                      }
                    : undefined
                }
              >
                {isDragging ? (
                  <div className="pointer-events-none absolute inset-x-1 inset-y-1 rounded-[8px] bg-[#ECECE6]" />
                ) : null}
                <div
                  className={cn(
                    "relative flex h-9 items-center gap-0.5 pb-2 pl-1",
                    isDragging && "invisible",
                  )}
                >
                  {sortable ? (
                    <button
                      type="button"
                      className="relative inline-flex shrink-0 cursor-grab touch-none p-0.5 before:absolute before:-inset-2 active:cursor-grabbing"
                      aria-label={`Reorder ${name} category`}
                      onPointerDown={(event) => startDrag(event, name)}
                    >
                      <DragHandle />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onChange(name)}
                    className={cn(
                      "relative flex h-full shrink-0 cursor-pointer items-center pr-4 text-[13px] font-medium transition-colors",
                      active
                        ? "text-foreground"
                        : "text-muted hover:text-foreground",
                    )}
                  >
                    <span className="whitespace-nowrap">{name}</span>
                    {active ? (
                      <span
                        className="absolute inset-x-0 -bottom-px h-[3px] bg-[#F57850]"
                        aria-hidden
                      />
                    ) : null}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {session && draggedLabel
        ? createPortal(
            <div
              ref={(node) => {
                ghostRef.current = node;
                if (node) placeGhostRef.current();
              }}
              inert
              aria-hidden
              className="pointer-events-none fixed top-0 left-0 z-40 flex h-9 items-center gap-1.5 rounded-[8px] border border-[#00000014] bg-white px-3 shadow-[0_12px_32px_rgba(17,17,24,0.18)]"
            >
              <DragHandle />
              <span className="text-[13px] font-semibold whitespace-nowrap text-[#111118]">
                {draggedLabel}
              </span>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
