import { Minus, Plus } from "lucide-react";

import { Button, ButtonSpinner } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useScrollLock } from "@/hooks/useScrollLock";
import { cn } from "@/utils/cn";

export type InventoryEditLotModalProps = {
  open: boolean;
  mode: "edit" | "add";
  productName: string;
  orderLabel?: string;
  currentQuantity?: number;
  location: string;
  locationOptions: readonly string[];
  quantity: number;
  reason: string;
  onQuantityChange: (value: number) => void;
  onLocationChange: (value: string) => void;
  onReasonChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  onRemove?: () => void;
  confirming?: boolean;
  removing?: boolean;
};

function QtyStepper({
  value,
  onChange,
  min = 0,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <button
        type="button"
        aria-label="Decrease quantity"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex size-10 items-center justify-center rounded-[8px] bg-[#E8EEE9] text-[#111118] hover:bg-[#DDE6DF]"
      >
        <Minus size={13} strokeWidth={2.5} />
      </button>
      <span className="min-w-[1.25rem] text-center text-[15px] font-medium text-[#111118]">
        {value}
      </span>
      <button
        type="button"
        aria-label="Increase quantity"
        onClick={() => onChange(value + 1)}
        className="flex size-10 items-center justify-center rounded-[8px] bg-[#E8EEE9] text-[#111118] hover:bg-[#DDE6DF]"
      >
        <Plus size={13} strokeWidth={2.5} />
      </button>
    </div>
  );
}

export function InventoryEditLotModal({
  open,
  mode,
  productName,
  orderLabel,
  currentQuantity,
  location,
  locationOptions,
  quantity,
  reason,
  onQuantityChange,
  onLocationChange,
  onReasonChange,
  onClose,
  onConfirm,
  onRemove,
  confirming = false,
  removing = false,
}: InventoryEditLotModalProps) {
  useScrollLock(open);
  if (!open) return null;

  const reasonOk = reason.trim().length >= 3;
  const locationOk = location.trim().length > 0 && location !== "—";
  const quantityOk = quantity >= 0;
  const changed =
    mode === "add"
      ? quantity > 0
      : currentQuantity !== undefined && quantity !== currentQuantity;
  const canConfirm =
    reasonOk && locationOk && quantityOk && (mode === "add" ? quantity > 0 : changed);
  const busy = confirming || removing;
  const title = mode === "add" ? "Add inventory" : "Edit quantity";

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#111118]/40 p-4">
      <div
        role="dialog"
        aria-labelledby="inventory-edit-lot-title"
        className="flex max-h-[min(92vh,640px)] w-full max-w-[480px] flex-col overflow-hidden rounded-[12px] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#00000014] px-6 pt-5 pb-3">
          <div className="min-w-0">
            <h2
              id="inventory-edit-lot-title"
              className="text-[18px] font-semibold text-[#111118]"
            >
              {title}
            </h2>
            <p className="mt-1 truncate text-[13px] text-[#6B7180]">{productName}</p>
            {orderLabel && mode === "edit" ? (
              <p className="mt-0.5 font-mono text-[12px] text-[#8A8A8A]">
                Order {orderLabel}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className="shrink-0 rounded-[8px] p-2 text-[#8A8A8A] hover:bg-[#F5F5F3] disabled:opacity-50"
          >
            ×
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-6 py-5">
          {mode === "edit" && currentQuantity !== undefined ? (
            <p className="text-[13px] text-[#6B7180]">
              Current on-hand:{" "}
              <span className="font-semibold text-[#111118]">
                {currentQuantity}
              </span>
            </p>
          ) : null}

          <div className="space-y-2">
            <span className="text-[12px] font-medium tracking-wide text-[#6B7180] uppercase">
              {mode === "add" ? "Quantity to add" : "New quantity"}
            </span>
            <QtyStepper
              value={quantity}
              min={0}
              onChange={onQuantityChange}
            />
          </div>

          <div className="space-y-2">
            <span className="text-[12px] font-medium tracking-wide text-[#6B7180] uppercase">
              Location
            </span>
            <Select
              value={location}
              onChange={onLocationChange}
              aria-label="Storage location"
              options={[
                { value: "", label: "Select location" },
                ...locationOptions.map((name) => ({ value: name, label: name })),
                ...(location &&
                location !== "—" &&
                !locationOptions.includes(location)
                  ? [{ value: location, label: location }]
                  : []),
              ]}
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="inventory-edit-reason"
              className="text-[12px] font-medium tracking-wide text-[#6B7180] uppercase"
            >
              Reason (required)
            </label>
            <Input
              id="inventory-edit-reason"
              value={reason}
              onChange={(event) => onReasonChange(event.target.value)}
              placeholder="e.g. spoilage, count correction, sample"
              className="text-[13px]"
            />
            <p className="text-[12px] text-[#8A8A8A]">
              Saved with the adjustment when the audit API is live. Until then,
              quantity still updates via PATCH.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#00000014] px-6 py-4">
          {mode === "edit" && onRemove ? (
            <Button
              type="button"
              variant="ghost"
              className="text-[#E25B5B] hover:bg-[#FCECEC]"
              disabled={busy}
              onClick={onRemove}
            >
              {removing ? <ButtonSpinner /> : null}
              Remove lot
            </Button>
          ) : (
            <span />
          )}
          <div className="ml-auto flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!canConfirm || busy}
              onClick={onConfirm}
              className={cn(!canConfirm && "opacity-60")}
            >
              {confirming ? <ButtonSpinner /> : null}
              {mode === "add" ? "Add" : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}