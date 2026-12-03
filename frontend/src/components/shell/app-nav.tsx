"use client";

import { cn } from "cn";
import { Menu, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { isActiveNavLink, visibleApps } from "@/lib/mes/navigation";
import { useMesSession } from "@/lib/mes/session";
import { LanguageSwitcher } from "./language-switcher";
import { LiveStatusIndicator } from "./live-status";
import { NotificationBell } from "./notification-bell";
import { ThemeSwitcher } from "./theme-switcher";

export function AppNav() {
  const { viewer, signOut } = useMesSession();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("shell");
  const labels = useDomainLabels();
  const [navOpen, setNavOpen] = useState(false);
  if (!viewer) return null;

  const apps = visibleApps(viewer);
  // One semantic list feeds both layouts: the inline row when the header fits
  // and the drawer below it, so the two can never offer different apps.
  const items = [
    { key: "home", href: "/", label: t("nav.home") },
    ...apps.map((app) => ({
      key: app.code,
      href: app.href,
      label: t(`apps.${app.code}.short`),
    })),
  ];
  const primaryRole = viewer.roles[0];
  // Role names follow the active locale; the code stays the data contract.
  const primaryRoleName = primaryRole
    ? labels.role(primaryRole.code)
    : t("nav.noRole");

  const linkClass = (href: string) =>
    cn(
      "text-sm font-medium transition-colors",
      isActiveNavLink(pathname, href)
        ? "text-primary underline underline-offset-4"
        : "text-muted-foreground hover:text-primary",
    );

  const handleSignOut = async () => {
    await signOut();
    router.replace("/signin");
  };

  const navLink = (item: { key: string; href: string; label: string }) => {
    const active = isActiveNavLink(pathname, item.href);
    return (
      <Link
        key={item.key}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={linkClass(item.href)}
        onClick={() => setNavOpen(false)}
      >
        {item.label}
      </Link>
    );
  };

  return (
    <nav
      aria-label={t("nav.menuTitle")}
      className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur"
    >
      <div className="flex items-center justify-between gap-4 px-4 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Brand names stay verbatim in every locale by design. */}
          <Link
            href="/"
            className="min-w-0 truncate font-semibold tracking-tight"
          >
            ERP-MES System
          </Link>
          <div className="hidden items-center gap-2 md:flex">
            {items.map(navLink)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <LiveStatusIndicator />
          {/* The inbox entry stays at every width: on a phone the two
              preference selects move into the drawer, but the unread count is
              the one header control no viewer should lose. */}
          <NotificationBell />
          {/* The two preference selects stay in the header from the small
              breakpoint up; below it they live at the foot of the drawer, so
              the row fits a phone without dropping either control. */}
          <div className="hidden items-center gap-3 sm:flex">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
          {/* Below the medium breakpoint the inline row does not fit, so the
              same app list moves into a drawer — one semantic list, two
              layouts, with the drawer closing as a link is chosen. */}
          <Sheet open={navOpen} onOpenChange={setNavOpen}>
            <SheetTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  className="md:hidden"
                  aria-label={t("nav.menu")}
                />
              }
            >
              <Menu aria-hidden />
            </SheetTrigger>
            <SheetContent side="left" className="gap-0 p-0">
              <SheetHeader className="border-b border-border">
                <SheetTitle>{t("nav.menuTitle")}</SheetTitle>
              </SheetHeader>
              <div className="flex flex-col gap-1 p-2">
                {items.map(navLink)}
              </div>
              <div className="mt-auto flex items-center gap-3 border-t border-border p-3 sm:hidden">
                <LanguageSwitcher id="language-switcher-drawer" />
                <ThemeSwitcher id="theme-switcher-drawer" />
              </div>
            </SheetContent>
          </Sheet>
          <DropdownMenu>
            {/* The trigger renders its own `<button>`, so composing the styled
                Button through `render` replaces it rather than nesting a second
                one — otherwise the DOM carries a button inside a button. The
                identity collapses to its icon below the small breakpoint; the
                accessible name keeps the viewer's name so the control still
                announces who is signed in. */}
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  aria-label={`${viewer.fullName} · ${primaryRoleName}`}
                  className="flex items-center gap-2 whitespace-nowrap"
                />
              }
            >
              <UserRound className="sm:hidden" aria-hidden />
              <span className="hidden text-sm sm:inline">
                {viewer.fullName}
              </span>
              <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
                {viewer.userCode}
              </span>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {primaryRoleName}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem className="text-sm" disabled>
                {viewer.fullName}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-sm text-muted-foreground"
                disabled
              >
                {viewer.department?.name ?? t("nav.noDepartment")} ·{" "}
                {primaryRoleName}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={handleSignOut}>
                {t("nav.signOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </nav>
  );
}
