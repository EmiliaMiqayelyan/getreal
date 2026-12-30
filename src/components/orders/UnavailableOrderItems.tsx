import { cn } from "@/utils/cn";
import { currency } from "@/utils/orderDetail";
import { unavailableReasonLabel } from "@/utils/unavailableProducts";
import type { UnavailableOrderItem } from "@/types/unavailableProduct";

const UNAVAILABLE_COLUMNS =
  "grid grid-cols-1 gap-2 px-4 sm:grid-cols-[minmax(0,1.7fr)_44px_minmax(108px,1fr)_72px] sm:items-center sm:gap-3";

export function UnavailableOrderItems({
  items,
  className,
}: {
  items: UnavailableOrderItem[];
  className?: string;
}) {
  if (!items.length) return null;

  return (
    <section className={className}>
      <h3 className="mb-3 text-[15px] font-semibold text-[#111118]">
        Unavailable Items
      </h3>
      <p className="mb-3 text-[13px] text-[#6D6F7B]">
        These products were not included in the order total, payment, packing,
        or delivery.
      </p>
      <div className="overflow-hidden rounded-[12px] border border-[#E6E6E8] bg-[#F7F7F8]">
        <div
          className={cn(
            UNAVAILABLE_COLUMNS,
            "hidden border-b border-[#E6E6E8] py-2.5 text-[11px] font-medium tracking-[0.04em] text-[#9AA0A6] uppercase sm:grid",
          )}
        >
          <div>Item</div>
          <div>Qty</div>
          <div>Reason</div>
          <div className="text-right">Was</div>
        </div>
        {items.map((item, index) => (
          <div
            key={`${item.name}-${index}`}
            aria-disabled
            className={cn(
              UNAVAILABLE_COLUMNS,
              "border-b border-[#ECECEC] py-3 text-[13px] last:border-b-0",
              "text-[#8A8A8A]",
            )}
          >
            <div className="min-w-0 sm:col-auto">
              <div className="font-medium break-words text-[#6D6F7B]">
                {item.name}
              </div>
              <div className="mt-1 text-[12px] text-[#9AA0A6] sm:hidden">
                {unavailableReasonLabel(item.reason)}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#8A8A8A] sm:hidden">
                <span>Qty {item.qty}</span>
                <span className="line-through">
                  Was {currency(item.qty * item.unitPrice)}
                </span>
              </div>
            </div>
            <div className="hidden tabular-nums sm:block">{item.qty}</div>
            <div className="hidden min-w-0 text-[12px] leading-snug sm:block">
              {item.reason === "out_of_stock"
                ? "Out of stock"
                : "No longer for sale"}
            </div>
            <div className="hidden text-right tabular-nums line-through decoration-[#C4C4C4] sm:block">
              {currency(item.qty * item.unitPrice)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
