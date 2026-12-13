"use client";

import { cn } from "cn";
import { ChevronDown, Menu, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  activeNavDestination,
  isActiveNavDestination,
  isActiveNavLink,
  MES_NAV_DESTINATIONS,
  visibleApps,
  visibleDestinationsFor,
} from "@/lib/mes/navigation";
import type { MesViewer } from "@/lib/mes/session";
import { useMesSession } from "@/lib/mes/session";
import { LanguageSwitcher } from "./language-switcher";
import { LiveStatusIndicator } from "./live-status";
import { NotificationBell } from "./notification-bell";
import { ThemeSwitcher } from "./theme-switcher";

const navLinkClass = (active: boolean) =>
  cn(
    "text-sm font-medium transition-colors",
    active
      ? "text-primary underline underline-offset-4"
      : "text-muted-foreground",
  );

export function AppNav() {
  const { viewer, signOut } = useMesSession();
  const router = useRouter();
  const t = useTranslations("shell");
  const labels = useDomainLabels();
  if (!viewer) return null;

  const primaryRole = viewer.roles[0];
  // Role names follow the active locale; the code stays the data contract.
  const primaryRoleName = primaryRole
    ? labels.role(primaryRole.code)
    : t("nav.noRole");

  const handleSignOut = async () => {
    await signOut();
    router.replace("/signin");
  };

  return (
    <nav
      aria-label={t("nav.menuTitle")}
      className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
          {/* Brand names stay verbatim in every locale by design. */}
          <Link
            href="/"
            className="min-w-0 truncate font-semibold tracking-tight"
          >
            ERP-MES System
          </Link>
          {/* Search-param-dependent active state stays behind a narrow Suspense
              boundary so the rest of the header does not wait for it. */}
          <Suspense fallback={<AppSwitcherFallback />}>
            <AppSwitcher viewer={viewer} />
          </Suspense>
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <LiveStatusIndicator />
          <NotificationBell />
          {/* The preference controls stay reachable at every width; their own
              triggers collapse to accessible icon-only controls below it. */}
          <div className="flex flex-wrap items-center gap-3">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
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
              <DropdownMenuSeparator />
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

function AppSwitcherFallback() {
  const t = useTranslations("shell");
  return (
    <Button
      variant="outline"
      size="sm"
      className="flex items-center gap-2 whitespace-nowrap"
      aria-label={t("nav.menu")}
      disabled
    >
      <Menu className="sm:hidden" aria-hidden />
      <span className="hidden text-sm sm:inline">{t("nav.menu")}</span>
      <ChevronDown aria-hidden />
    </Button>
  );
}

function AppSwitcher({ viewer }: { viewer: MesViewer }) {
  const tNav = useTranslations("shell.nav");
  const tApps = useTranslations("shell.apps");
  const tDestination = useTranslations();
  const t = useTranslations("shell");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const apps = visibleApps(viewer);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="flex items-center gap-2 whitespace-nowrap"
            aria-label={t("nav.menu")}
          />
        }
      >
        <Menu className="sm:hidden" aria-hidden />
        <span className="hidden text-sm sm:inline">{t("nav.menu")}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(60vh,32rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto"
      >
        <DropdownMenuGroup>
          <DropdownMenuLinkItem
            render={<Link href="/" />}
            aria-current={isActiveNavLink(pathname, "/") ? "page" : undefined}
            className={navLinkClass(isActiveNavLink(pathname, "/"))}
          >
            {tNav("home")}
          </DropdownMenuLinkItem>
          {apps.map((app) => {
            const destinations = visibleDestinationsFor(viewer, app.code);
            if (destinations.length === 0) return null;
            const label = tApps(`${app.code}.short`);
            const active =
              activeNavDestination(viewer, app.code, pathname, search) !== null;
            const hasSubmenu = MES_NAV_DESTINATIONS[app.code].length > 1;

            if (!hasSubmenu) {
              const destination = destinations[0];
              const current = isActiveNavDestination(
                viewer,
                app.code,
                pathname,
                search,
                destination,
              );
              return (
                <DropdownMenuLinkItem
                  key={app.code}
                  render={<Link href={destination.href} />}
                  aria-current={current ? "page" : undefined}
                  className={navLinkClass(current)}
                >
                  {tDestination(destination.labelKey)}
                </DropdownMenuLinkItem>
              );
            }

            return (
              <DropdownMenuSub key={app.code}>
                <DropdownMenuSubTrigger
                  data-current={active ? "true" : undefined}
                  className={cn(
                    "text-sm font-medium",
                    active && "text-primary underline underline-offset-4",
                  )}
                >
                  {label}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="w-60 max-w-[calc(100vw-2rem)]">
                    <DropdownMenuGroup>
                      {destinations.map((destination) => {
                        const current = isActiveNavDestination(
                          viewer,
                          app.code,
                          pathname,
                          search,
                          destination,
                        );
                        return (
                          <DropdownMenuLinkItem
                            key={destination.id}
                            render={<Link href={destination.href} />}
                            aria-current={current ? "page" : undefined}
                            className={navLinkClass(current)}
                          >
                            {tDestination(destination.labelKey)}
                          </DropdownMenuLinkItem>
                        );
                      })}
                    </DropdownMenuGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
