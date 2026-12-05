"use client";

import { useCallback, useState } from "react";

import { PAGE_SIZE } from "@/lib/directory-view";

// How many farm cards render per page — keeps the DOM light when the
// directory holds thousands of farms.
export { PAGE_SIZE };

/**
 * How many results to render. Back to the first page whenever `filterKey`
 * changes — adjusting state during render (React's documented pattern) rather
 * than in an effect, so a filter change never paints a stale page count.
 */
export function useDirectoryPaging(filterKey: string) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (filterKey !== prevFilterKey) {
    setPrevFilterKey(filterKey);
    setVisibleCount(PAGE_SIZE);
  }

  const loadMore = useCallback(
    () => setVisibleCount((count) => count + PAGE_SIZE),
    [],
  );

  return { visibleCount, loadMore };
}
