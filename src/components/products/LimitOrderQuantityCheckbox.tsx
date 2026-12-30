import { Checkbox } from "@/components/ui/Checkbox";
import { LIMIT_ORDER_QUANTITY_LABEL } from "@/utils/inventoryOrderLimit";
import { cn } from "@/utils/cn";

type LimitOrderQuantityCheckboxProps = {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (next: boolean) => void;
  /** Compact table control with the full label as the accessible name. */
  compact?: boolean;
  className?: string;
};

export function LimitOrderQuantityCheckbox({
  id,
  checked,
  disabled = false,
  onCheckedChange,
  compact = false,
  className,
}: LimitOrderQuantityCheckboxProps) {
  if (compact) {
    return (
      <label
        htmlFor={id}
        title={LIMIT_ORDER_QUANTITY_LABEL}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center",
          disabled && "cursor-not-allowed opacity-40",
          className,
        )}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={LIMIT_ORDER_QUANTITY_LABEL}
          onChange={(event) => onCheckedChange(event.target.checked)}
          className="bg-surface checked:border-foreground checked:bg-foreground size-4 appearance-none rounded-[4px] border border-[#00000014] checked:bg-[url('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2012%2012%22%3E%3Cpath%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%221.5%22%20d%3D%22M2.5%206.5%204.8%208.8%209.5%203.5%22%2F%3E%3C%2Fsvg%3E')] checked:bg-center checked:bg-no-repeat disabled:pointer-events-none"
        />
      </label>
    );
  }

  return (
    <Checkbox
      id={id}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onCheckedChange(event.target.checked)}
      label={LIMIT_ORDER_QUANTITY_LABEL}
      className={className}
    />
  );
}
