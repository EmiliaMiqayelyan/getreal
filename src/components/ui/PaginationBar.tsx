import { Button } from "@/components/ui/Button";
import { PAGE_SIZE_OPTIONS } from "@/constants/pagination";
import { cn } from "@/utils/cn";

type PaginationBarProps = {
  page: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  disabled?: boolean;
  className?: string;
};

function pageWindow(
  page: number,
  totalPages: number,
): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  const sorted = Array.from(pages)
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((left, right) => left - right);

  const windowed: Array<number | "ellipsis"> = [];
  for (const value of sorted) {
    const previous = windowed[windowed.length - 1];
    if (typeof previous === "number" && value - previous > 1) {
      windowed.push("ellipsis");
    }
    windowed.push(value);
  }
  return windowed;
}

/** Numbered Prev / Next controls for admin list pages. */
export function PaginationBar({
  page,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  disabled = false,
  className,
}: PaginationBarProps) {
  if (total <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const sizeOptions = PAGE_SIZE_OPTIONS.includes(
    pageSize as (typeof PAGE_SIZE_OPTIONS)[number],
  )
    ? PAGE_SIZE_OPTIONS
    : [...PAGE_SIZE_OPTIONS, pageSize].sort((left, right) => left - right);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 pt-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[12px] font-medium text-[#6B7180]">
          {from}–{to} of {total}
        </p>
        {onPageSizeChange ? (
          <label className="flex items-center gap-2 text-[12px] font-medium text-[#6B7180]">
            Rows per page
            <select
              value={pageSize}
              disabled={disabled}
              aria-label="Rows per page"
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-[30px] rounded-[9.38px] border border-[#00000014] bg-white px-2 text-[12px] font-semibold text-[#111118] outline-none focus:border-black/20 disabled:opacity-40"
            >
              {sizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="outline"
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </Button>
        {pageWindow(page, totalPages).map((entry, index) =>
          entry === "ellipsis" ? (
            <span
              key={`ellipsis-${index}`}
              className="px-1 text-[12px] font-medium text-[#8A8A8A]"
            >
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              disabled={disabled}
              aria-current={entry === page ? "page" : undefined}
              onClick={() => onPageChange(entry)}
              className={cn(
                "h-[30px] min-w-[30px] rounded-[9.38px] px-2 text-[12px] font-semibold",
                entry === page
                  ? "bg-[#2E2E2E] text-white"
                  : "border border-[#00000014] bg-white text-[#111118] hover:bg-[#F7F7F7]",
                disabled && "opacity-40",
              )}
            >
              {entry}
            </button>
          ),
        )}
        <Button
          variant="outline"
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
