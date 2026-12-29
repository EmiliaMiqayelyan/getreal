import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

import { useFloatingMenu } from "@/hooks/useFloatingMenu";
import { cn } from "@/utils/cn";
import { floatingMenuStyle } from "@/utils/floatingMenu";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type SelectProps = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  "aria-label"?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  /** Bordered field (default) or Figma flat "v Label" control */
  variant?: "default" | "flat";
};

const ROW_H = 36;

export function Select({
  value,
  onChange,
  options,
  placeholder,
  className,
  buttonClassName,
  disabled = false,
  size = "md",
  variant = "default",
  "aria-label": ariaLabel,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const menuBox = useFloatingMenu(open, buttonRef, listRef, {
    minWidth: 240,
    maxHeight: 240,
  });

  const cleanOptions = options.filter(
    (option) => option.label.trim().length > 0,
  );
  const selected = cleanOptions.find((option) => option.value === value);
  const displayLabel = selected?.label || placeholder || "";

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

  const isFlat = variant === "flat";

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? displayLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "relative flex cursor-pointer items-center text-left transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50",
          isFlat
            ? "h-auto w-auto gap-1 border-0 bg-transparent p-0 text-[13px]"
            : cn(
                "w-full justify-between rounded-[9.38px] border border-[#00000014] bg-white",
                "focus:border-black/20",
                open && "border-black/20",
                size === "sm"
                  ? "h-[33.75px] py-0 pr-8 pl-3 text-[13px]"
                  : "h-[33.75px] py-0 pr-9 pl-3.5 text-[13px]",
              ),
          selected || displayLabel ? "text-foreground" : "text-muted",
          buttonClassName,
        )}
      >
        {isFlat ? (
          <ChevronDown
            size={14}
            className={cn(
              "text-muted shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        ) : null}
        <span className="truncate">{displayLabel || "\u00A0"}</span>
        {!isFlat ? (
          <ChevronDown
            size={14}
            className={cn(
              "text-muted pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 transition-transform",
              open && "rotate-180",
            )}
          />
        ) : null}
      </button>

      {open
        ? createPortal(
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={ariaLabel ?? displayLabel}
              data-scroll-lock-allow
              className={cn(
                "ui-select-menu fixed z-[80] overflow-x-hidden overflow-y-auto overscroll-contain",
                "flex flex-col gap-0 rounded-[8px] border border-[#00000014] bg-white p-0",
                "shadow-[0_8px_24px_rgba(0,0,0,0.12)]",
              )}
              style={floatingMenuStyle(menuBox)}
            >
              {cleanOptions.map((option, index) => {
                const isSelected = option.value === value;
                const label = option.label.trim() || "\u00A0";

                return (
                  <li
                    key={`${option.value}::${option.label}::${index}`}
                    role="presentation"
                    className="m-0 block h-9 max-h-9 min-h-9 shrink-0 list-none overflow-hidden p-0"
                    style={{
                      height: ROW_H,
                      maxHeight: ROW_H,
                      minHeight: ROW_H,
                    }}
                  >
                    <button
                      type="button"
                      role="option"
                      title={option.label}
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      onClick={() => {
                        if (option.disabled) return;
                        onChange(option.value);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex h-full w-full cursor-pointer items-center overflow-hidden px-3 text-left text-[13px] leading-5 whitespace-nowrap transition-colors",
                        "disabled:cursor-not-allowed disabled:opacity-40",
                        isSelected
                          ? "bg-[#28402B] font-medium text-white hover:bg-[#28402B]"
                          : "bg-white text-[#111118] hover:bg-[#F5F5F3]",
                      )}
                      style={{ height: ROW_H }}
                    >
                      <span className="block min-w-0 flex-1 truncate overflow-hidden text-ellipsis whitespace-nowrap">
                        {label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>,
            document.body,
          )
        : null}
    </div>
  );
}

type MultiSelectProps = {
  values: string[];
  onChange: (values: string[]) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  "aria-label"?: string;
  disabled?: boolean;
  variant?: "default" | "flat";
  /** Show an in-menu search field when the option list is long (default: 12+). */
  searchableWhen?: number;
};

/** Flat or bordered list that stays open so more than one option can be chosen. */
export function MultiSelect({
  values,
  onChange,
  options,
  placeholder,
  className,
  buttonClassName,
  disabled = false,
  variant = "default",
  "aria-label": ariaLabel,
  searchableWhen = 12,
}: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const menuBox = useFloatingMenu(open, buttonRef, listRef, {
    minWidth: 240,
    maxHeight: 280,
  });

  const cleanOptions = options.filter(
    (option) => option.label.trim().length > 0,
  );
  const searchable = cleanOptions.length >= searchableWhen;
  const normalizedQuery = query.trim().toLowerCase();
  const visibleOptions =
    searchable && normalizedQuery
      ? cleanOptions.filter((option) =>
          option.label.toLowerCase().includes(normalizedQuery),
        )
      : cleanOptions;
  const selectedLabels = values
    .map(
      (value) => cleanOptions.find((option) => option.value === value)?.label,
    )
    .filter((label): label is string => Boolean(label));
  const displayLabel = selectedLabels.join(", ") || placeholder || "";

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }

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

  const isFlat = variant === "flat";

  function toggle(value: string) {
    onChange(
      values.includes(value)
        ? values.filter((current) => current !== value)
        : [...values, value],
    );
  }

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        title={displayLabel}
        aria-label={ariaLabel ?? displayLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "relative flex max-w-full cursor-pointer items-center text-left transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50",
          isFlat
            ? "h-auto w-full min-w-0 gap-1 border-0 bg-transparent p-0 text-[13px]"
            : cn(
                "w-full justify-between rounded-[9.38px] border border-[#00000014] bg-white",
                "focus:border-black/20",
                open && "border-black/20",
                "h-[33.75px] py-0 pr-9 pl-3.5 text-[13px]",
              ),
          selectedLabels.length ? "text-foreground" : "text-muted",
          buttonClassName,
        )}
      >
        {isFlat ? (
          <ChevronDown
            size={14}
            className={cn(
              "text-muted shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        ) : null}
        <span className="truncate">{displayLabel || "\u00A0"}</span>
        {!isFlat ? (
          <ChevronDown
            size={14}
            className={cn(
              "text-muted pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 transition-transform",
              open && "rotate-180",
            )}
          />
        ) : null}
      </button>

      {open
        ? createPortal(
            <div
              ref={listRef}
              id={listId}
              data-scroll-lock-allow
              className={cn(
                "ui-select-menu fixed z-[80] overflow-hidden overscroll-contain",
                "flex flex-col rounded-[8px] border border-[#00000014] bg-white p-0",
                "shadow-[0_8px_24px_rgba(0,0,0,0.12)]",
              )}
              style={floatingMenuStyle(menuBox)}
            >
              {searchable ? (
                <div className="shrink-0 border-b border-[#00000014] p-2">
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search coolers"
                    aria-label="Search options"
                    className="h-8 w-full rounded-[6px] border border-[#00000014] px-2.5 text-[13px] text-[#111118] outline-none placeholder:text-[#8A8A8A] focus:border-black/20"
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                  />
                </div>
              ) : null}
              <ul
                role="listbox"
                aria-multiselectable="true"
                aria-label={ariaLabel ?? displayLabel}
                className="m-0 flex max-h-[240px] list-none flex-col gap-0 overflow-x-hidden overflow-y-auto overscroll-contain p-0"
              >
                {visibleOptions.length === 0 ? (
                  <li className="px-3 py-2 text-[13px] text-[#8A8A8A]">
                    No matches
                  </li>
                ) : (
                  visibleOptions.map((option, index) => {
                    const isSelected = values.includes(option.value);
                    const label = option.label.trim() || "\u00A0";

                    return (
                      <li
                        key={`${option.value}::${option.label}::${index}`}
                        role="presentation"
                        className="m-0 block h-9 max-h-9 min-h-9 shrink-0 list-none overflow-hidden p-0"
                        style={{
                          height: ROW_H,
                          maxHeight: ROW_H,
                          minHeight: ROW_H,
                        }}
                      >
                        <button
                          type="button"
                          role="option"
                          title={option.label}
                          aria-selected={isSelected}
                          disabled={option.disabled}
                          onClick={() => {
                            if (option.disabled) return;
                            toggle(option.value);
                          }}
                          className={cn(
                            "flex h-full w-full cursor-pointer items-center gap-2 overflow-hidden px-3 text-left text-[13px] leading-5 whitespace-nowrap transition-colors",
                            "disabled:cursor-not-allowed disabled:opacity-40",
                            isSelected
                              ? "bg-[#28402B] font-medium text-white hover:bg-[#28402B]"
                              : "bg-white text-[#111118] hover:bg-[#F5F5F3]",
                          )}
                          style={{ height: ROW_H }}
                        >
                          <span className="block min-w-0 flex-1 truncate overflow-hidden text-ellipsis whitespace-nowrap">
                            {label}
                          </span>
                          {isSelected ? (
                            <Check
                              size={14}
                              strokeWidth={2.5}
                              className="shrink-0"
                            />
                          ) : (
                            <span className="size-3.5 shrink-0" aria-hidden />
                          )}
                        </button>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
