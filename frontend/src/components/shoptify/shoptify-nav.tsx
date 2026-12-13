"use client";

import { cn } from "cn";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const ITEMS = [
  { href: "/shoptify", key: "stores", exact: true },
  { href: "/shoptify/orders", key: "orders", exact: false },
  { href: "/shoptify/catalog", key: "products", exact: false },
  { href: "/shoptify/customers", key: "customers", exact: false },
  { href: "/shoptify/discounts", key: "discounts", exact: false },
  { href: "/shoptify/analytics", key: "analytics", exact: false },
  { href: "/shoptify/finance", key: "finance", exact: false },
  { href: "/shoptify/automation", key: "automation", exact: false },
] as const;

/**
 * Always-visible second-level navigation for the commerce app.
 *
 * The app switcher is a dropdown two levels deep, which is easy to miss: a
 * store manager should see the management workspaces the moment the module
 * opens, not only after discovering the Menu button. The current section stays
 * underlined so the shell reads as one workspace.
 */
export function ShoptifyNav() {
  const t = useTranslations("shoptify.nav");
  const pathname = usePathname();

  return (
    <nav
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-3"
    >
      {ITEMS.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "text-sm font-medium transition-colors",
              active
                ? "text-primary underline underline-offset-4"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(item.key)}
          </Link>
        );
      })}
    </nav>
  );
}
