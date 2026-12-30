import { useEffect, useId, useRef, type ReactNode } from "react";

import { CloseIcon } from "@/components/icons";
import { MODAL_TITLE } from "@/constants/table";
import { useScrollLock } from "@/hooks/useScrollLock";
import { cn } from "@/utils/cn";

export type ModalSize = "sm" | "md" | "lg" | "xl";

type ModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  size?: ModalSize;
  /** Stacking order for nested dialogs (e.g. confirms above other modals). */
  zIndexClass?: string;
};

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[540px]",
  lg: "max-w-[720px]",
  xl: "max-w-[860px]",
};

/** Open modals, oldest first. Escape closes only the last one. */
const openModalStack: symbol[] = [];

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  className,
  size = "md",
  zIndexClass = "z-50",
}: ModalProps) {
  useScrollLock(open);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const token = Symbol("modal");
    openModalStack.push(token);

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (openModalStack[openModalStack.length - 1] !== token) return;
      onCloseRef.current();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const index = openModalStack.indexOf(token);
      if (index >= 0) openModalStack.splice(index, 1);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 flex items-start justify-center overflow-hidden overscroll-none p-6 sm:items-center",
        zIndexClass,
      )}
    >
      <button
        type="button"
        aria-label="Close dialog overlay"
        className="fixed inset-0 bg-[#333333]/70"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          "bg-surface relative z-10 flex max-h-[calc(100dvh-3rem)] w-full flex-col overflow-hidden overscroll-contain rounded-2xl shadow-xl",
          SIZE_CLASS[size],
          className,
        )}
      >
        <div className="border-border flex items-center justify-between border-b px-6 py-4">
          <h2 id={titleId} className={MODAL_TITLE}>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted-strong hover:bg-surface-hover hover:text-foreground rounded-md p-1 transition-colors"
          >
            <CloseIcon />
          </button>
        </div>

        <div
          data-scroll-lock-allow
          className="flex-1 overflow-y-auto overscroll-contain px-6 py-5"
        >
          {children}
        </div>

        {footer ? (
          <div className="border-border flex items-center justify-end gap-2 border-t px-6 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
