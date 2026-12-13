"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import {
  defaultTabFor,
  type MesModuleCode,
  tabDestinationsFor,
} from "./navigation";
import type { MesViewer } from "./session";
import { resolveTabFromSearch, withTabParam } from "./tab-navigation";

/**
 * URL-backed selection for a module's first-level tabs.
 *
 * The shared navigation catalog supplies both the allowed values and the
 * existing default, so a missing, unknown, or role-forbidden `tab` resolves to
 * the same safe screen here and in the app switcher.
 */
export function useTabNavigation<T extends string>(
  viewer: MesViewer | null,
  app: MesModuleCode,
): {
  activeTab: T | null;
  allowedTabs: readonly T[];
  selectTab: (tab: T) => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const allowedTabs = useMemo(
    () =>
      tabDestinationsFor(viewer, app).map(
        (destination) => destination.tab as T,
      ),
    [viewer, app],
  );
  const fallback = defaultTabFor(viewer, app) as T | null;
  const search = searchParams.toString();
  const activeTab = fallback
    ? resolveTabFromSearch(search, allowedTabs, fallback)
    : null;

  const selectTab = useCallback(
    (tab: T) => {
      if (!allowedTabs.includes(tab)) return;
      const query = withTabParam(search, tab);
      router.push(`${pathname}?${query}`, { scroll: false });
    },
    [allowedTabs, pathname, router, search],
  );

  return { activeTab, allowedTabs, selectTab };
}
