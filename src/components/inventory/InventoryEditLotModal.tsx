import { useEffect, useId, useState } from "react";
import { Minus, Plus, X } from "lucide-react";

import { ButtonSpinner } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useScrollLock } from "@/hooks/useScrollLock";
import { cn } from "@/utils/cn";

export type InventoryEditLotModalProps = {
  open: boolean;
  mode: "edit" | "add";
  productName: string;
  distributor: string;
  source: string;
  currentQuantity?: number;
  quantity: number;
  reason: string;
  onQuantityChange: (value: number) => void;
  onReasonChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  onRemove?: () => void | Promise<void>;
  confirming?: boolean;
};

function QtyControl({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  function commit(raw: string) {
    const parsed = Number.parseInt(raw.replace(/[^\d]/g, ""), 10);
    const next = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    setText(String(next));
    onChange(next);
  }

  return (
    <div className="flex items-center gap-2">
      <input
        inputMode="numeric"
        aria-label="Available quantity"
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const raw = event.target.value.replace(/[^\d]/g, "");
          setText(raw);
          if (raw === "") return;
          onChange(Math.max(0, Number.parseInt(raw, 10) || 0));
        }}
        onBlur={() => commit(text)}
        className="h-9 w-[52px] rounded-[8px] border border-[#E4E4E4] bg-white px-2 text-center text-[14px] text-[#111118] outline-none focus:border-[#111118]/30 disabled:bg-[#F7F7F7]"
      />
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={disabled || value <= 0}
        onClick={() => onChange(Math.max(0, value - 1))}
        className="flex size-8 items-center justify-center rounded-full bg-[#E8EEE9] text-[#6B7180] hover:bg-[#DDE6DF] disabled:opacity-40"
      >
        <Minus size={14} strokeWidth={2.25} />
      </button>
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={disabled}
        onClick={() => onChange(value + 1)}
        className="flex size-8 items-center justify-center rounded-full bg-[#E8EEE9] text-[#6B7180] hover:bg-[#DDE6DF] disabled:opacity-40"
      >
        <Plus size={14} strokeWidth={2.25} />
      </button>
    </div>
  );
}

export function InventoryEditLotModal({
  open,
  mode,
  productName,
  distributor,
  source,
  currentQuantity,
  quantity,
  reason,
  onQuantityChange,
  onReasonChange,
  onClose,
  onConfirm,
  onRemove,
  confirming = false,
}: InventoryEditLotModalProps) {
  useScrollLock(open);
  const purposeId = useId();
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!open) setConfirmRemove(false);
  }, [open]);

  if (!open) return null;

  const purposeOk = reason.trim().length > 0;
  const changed =
    mode === "add"
      ? quantity > 0
      : currentQuantity !== undefined && quantity !== currentQuantity;
  const canConfirm = purposeOk && changed && !confirming;
  const title = mode === "add" ? "Add Inventory" : "Edit Inventory";

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#111118]/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-edit-lot-title"
        className="flex w-full max-w-[520px] flex-col overflow-hidden rounded-[16px] bg-white shadow-[0_18px_50px_rgba(0,0,0,0.18)]"
      >
        <div className="flex items-start justify-between gap-4 px-7 pt-6">
          <h2
            id="inventory-edit-lot-title"
            className="text-[20px] font-semibold tracking-tight text-[#111118]"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={confirming}
            onClick={onClose}
            className="rounded-[8px] p-1 text-[#8A8A8A] hover:bg-[#F5F5F3] disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-7 pt-5 pb-2">
          <p className="text-[15px] font-semibold text-[#111118]">
            {productName}
          </p>
          <div className="mt-2 grid grid-cols-[88px_1fr] gap-y-1 text-[13px]">
            <span className="text-[#6B7180]">Distributor:</span>
            <span className="text-[#111118]">{distributor || "—"}</span>
            <span className="text-[#6B7180]">Source:</span>
            <span className="text-[#111118]">{source || "—"}</span>
          </div>

          <div className="mt-6">
            <p className="mb-2 text-[13px] font-medium text-[#111118]">
              Available QTY
            </p>
            <QtyControl
              value={quantity}
              onChange={onQuantityChange}
              disabled={confirming}
            />
          </div>

          <div className="mt-5">
            <label
              htmlFor={purposeId}
              className="mb-2 block text-[13px] font-medium text-[#111118]"
            >
              Edit Purpose
            </label>
            <textarea
              id={purposeId}
              value={reason}
              disabled={confirming}
              onChange={(event) => onReasonChange(event.target.value)}
              rows={4}
              className="min-h-[96px] w-full resize-none rounded-[8px] border border-[#E4E4E4] bg-white px-3 py-2.5 text-[13px] text-[#111118] outline-none focus:border-[#111118]/30 disabled:bg-[#F7F7F7]"
            />
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between gap-5 px-7 pb-6">
          {mode === "edit" && onRemove ? (
            <button
              type="button"
              disabled={confirming}
              onClick={() => setConfirmRemove(true)}
              className={cn(
                "text-[14px] font-medium text-[#E25B5B] hover:text-[#C94444]",
                confirming && "opacity-50",
              )}
            >
              Remove
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-5">
            <button
              type="button"
              disabled={confirming}
              onClick={onClose}
              className={cn(
                "text-[14px] font-medium text-[#6B7180] hover:text-[#111118]",
                confirming && "opacity-50",
              )}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={onConfirm}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-[#2B2B2B] px-5 text-[14px] font-semibold text-white hover:bg-[#1A1A1A] disabled:opacity-40"
            >
              {confirming ? <ButtonSpinner /> : null}
              Save Changes
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title="Remove inventory"
        message={`Remove this lot from ${productName || "inventory"}?`}
        confirmLabel="Remove"
        confirmVariant="danger"
        zIndexClass="z-[100]"
        onClose={() => setConfirmRemove(false)}
        onConfirm={async () => {
          await onRemove?.();
        }}
      />
    </div>
  );
}
