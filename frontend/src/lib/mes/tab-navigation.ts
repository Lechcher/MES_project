import { resolveAllowedTab } from "./navigation";

/** Resolve the tab encoded in a query string against the viewer's allowed set. */
export function resolveTabFromSearch<T extends string>(
  search: string,
  allowed: readonly T[],
  fallback: T,
): T {
  return resolveAllowedTab(
    new URLSearchParams(search).get("tab"),
    allowed,
    fallback,
  );
}

/** Set one tab without discarding the module's other URL-driven state. */
export function withTabParam(search: string, tab: string): string {
  const params = new URLSearchParams(search);
  params.set("tab", tab);
  return params.toString();
}
