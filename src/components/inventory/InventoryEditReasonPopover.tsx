import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useFloatingMenu } from "@/hooks/useFloatingMenu";
import {
  formatEditReasonDate,
  type InventoryEditReason,
} from "@/utils/inventoryEditReasons";
import { floatingMenuStyle } from "@/utils/floatingMenu";

export function InventoryEditReasonPopover({
  reasons,
}: {
  reasons: InventoryEditReason[];
}) {
  const [open, setOpen] = useState(false);
  const cellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number>(0);
  const box = useFloatingMenu(open, cellRef, panelRef, {
    width: 280,
    gap: 8,
    maxHeight: 280,
  });

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node;
      if (
        cellRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [open]);

  function show() {
    window.clearTimeout(hideTimer.current);
    setOpen(true);
  }

  function hide() {
    hideTimer.current = window.setTimeout(() => setOpen(false), 140);
  }

  if (!reasons.length) return <span />;

  return (
    <>
      <button
        ref={cellRef}
        type="button"
        className="justify-self-start text-[12px] text-[#6B7180] hover:text-[#111118]"
        onMouseEnter={show}
        onMouseLeave={hide}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
      >
        View Reason
      </button>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              role="tooltip"
              className="fixed z-[90] overflow-y-auto rounded-[12px] border border-[#00000014] bg-white px-4 py-3 shadow-[0_10px_28px_rgba(0,0,0,0.14)]"
              style={floatingMenuStyle(box)}
              onMouseEnter={show}
              onMouseLeave={hide}
            >
              <div className="mb-2 text-[10px] font-semibold tracking-[0.08em] text-[#8A8A8A] uppercase">
                Edit Reason
              </div>
              <div className="space-y-3">
                {reasons.map((entry, index) => (
                  <div key={`${entry.at}-${entry.reason}-${index}`}>
                    <p className="text-[12px] text-[#111118]">
                      <span className="font-semibold">
                        {formatEditReasonDate(entry.at)}
                      </span>{" "}
                      <span className="text-[#8A8A8A]">by {entry.by}</span>
                    </p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[#111118]">
                      {entry.reason}
                    </p>
                  </div>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
