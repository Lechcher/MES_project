"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

const TASK_PARAM = "task";

/**
 * The board's selection lives in the URL (`?task=<id>`) so a selected ticket
 * can be shared, refreshed, and moved through with back/forward — and so the
 * inspector's deep link and the detail page's route describe the same card.
 * Selecting on a narrow viewport routes to the detail page instead.
 */
export function useBoardSelection(): {
  selectedTaskId: string | null;
  selectTask: (taskId: string) => void;
  clearSelection: () => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedTaskId = searchParams.get(TASK_PARAM);

  const selectTask = useCallback(
    (taskId: string) => {
      const params = new URLSearchParams(window.location.search);
      params.set(TASK_PARAM, taskId);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router],
  );

  const clearSelection = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    params.delete(TASK_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }, [pathname, router]);

  return { selectedTaskId, selectTask, clearSelection };
}
