import { useState } from "react";

import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";

/**
 * Slices an in-memory list into numbered pages.
 * `resetKey` should change when filters change so the page starts over.
 */
export function usePagedList<T>(
  items: T[],
  resetKey: string,
  initialPageSize = DEFAULT_PAGE_LIMIT,
) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const [key, setKey] = useState(resetKey);

  if (key !== resetKey) {
    setKey(resetKey);
    setPage(1);
  }

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const visible = items.slice(start, start + pageSize);

  function setPageSize(nextSize: number) {
    setPageSizeState(nextSize);
    setPage(1);
  }

  return {
    page: safePage,
    setPage,
    total,
    totalPages,
    pageSize,
    setPageSize,
    visible,
  };
}
