# Design

## Context

`AppNav` currently builds one flat list from `visibleApps()` and renders it twice: inline from the medium breakpoint and inside a Sheet below it. `visibleApps()` owns Layer-1 visibility, while `access.ts` owns create/tab permissions. Planning, Performance, Settings, and Bug Reports keep their first-level tabs only in component state; the Planning Schedule already demonstrates URL-driven state and a local Suspense boundary around `useSearchParams`.

The installed shadcn dropdown wraps Base UI submenu primitives but has no link-item wrapper. The installed Base UI version does expose `Menu.LinkItem`, including Next-compatible `render` composition and `closeOnClick`. Language and theme switchers already collapse to accessible icon-only controls below the small breakpoint; only their parent wrapper currently hides them on phones.

## Goals / Non-Goals

**Goals:**

- Use one navigation tree and one role-filtered destination catalog for every viewport.
- Preserve semantic links, built-in Base UI keyboard/pointer behavior, and direct browser navigation.
- Make the URL the single source of truth for first-level tab selection, including active-menu state.
- Reuse existing permissions, translations, and module defaults without changing server authorization.

**Non-Goals:**

- No backend, GraphQL, database, or authorization-matrix change.
- No navigation entries for record pages, filters, Jobs Board/List layout, or tabs nested inside another tab.
- No custom menu keyboard/hover engine, visual redesign, or new dependency.
- No removal of the account menu, notifications, live status, preferences, or skip link.

## Decisions

### 1. Replace both navigation presentations with one dropdown

Render one app switcher beside the brand at every width. Remove the inline app-link container, navigation Sheet, and `navOpen` state. Use a `Button` composed into `DropdownMenuTrigger`; it keeps an accessible Menu label and may collapse to an icon-only presentation on phones.

Show the existing language and theme switchers at every width by removing their hiding wrapper. Their existing icon-only phone variants preserve header space. The notification, live-status, and account controls stay in place.

**Alternative considered:** Retain a Sheet on phones. Rejected because it would preserve two navigation trees and require a separate solution for nested destinations.

### 2. Extend the shared navigation model into a role-filtered destination catalog

Keep `MES_APPS` as the top-level order and Layer-1 app gate so the Home launcher remains compatible. Add destination descriptors and pure resolvers in `navigation.ts`; each descriptor carries a stable ID, href, fully qualified translation key, and optional default marker. Reuse `canCreateTicket`, `canSeeApprovalBoard`, violation permissions, `settingsMenusFor`, and `canReviewBugReports` for Layer-2 filtering rather than duplicating role lists.

| Menu | Destinations | Additional gate |
| --- | --- | --- |
| Home | `/` | None |
| Jobs | `/jobs`, `/jobs/new` | Create Ticket uses `canCreateTicket` |
| Planning | `?tab=calendar`, `leave`, `board`, `attendance`; `/planning/leave/new` | Approval Board uses `canSeeApprovalBoard` |
| Performance | `?tab=personal`, `audit`, `violations` | Violations uses existing file/review permissions |
| Settings | `?tab=users`, `org`, `rbac`, `telegram`, `audit`, `account` | Filtered by `settingsMenusFor` |
| Audit Log | `/audit-log` | Existing Layer-1 gate |
| Telegram | `/telegram` | Existing Layer-1 gate |
| shoptify | `/shoptify`, `/orders`, `/catalog`, `/customers`, `/finance`, `/automation` | Existing Layer-1 gate |
| Bug Reports | `?tab=report`, `mine`, `review` | Review uses `canReviewBugReports` |

A module with destinations renders a submenu even when a role sees only its overview; Home, Audit Log, and Telegram remain direct items. The catalog also supplies each tabbed module's allowed tab IDs and existing default: Planning `calendar`, Performance `personal`, Bug Reports `report`, and Settings' first permitted menu.

**Alternative considered:** Build menu entries inline in `AppNav`. Rejected because the views and active-link logic would then need separate copies of tab and permission knowledge.

### 3. Add a semantic dropdown link item and use built-in submenu behavior

Add `DropdownMenuLinkItem` to the existing shadcn primitive with the same visual styling as `DropdownMenuItem`, wrapping `MenuPrimitive.LinkItem`. Default it to `closeOnClick=true` for this navigation use case and compose Next `Link` through `render`, preserving real `href` behavior rather than calling the router from a menu-item click handler.

Compose entries inside `DropdownMenuGroup`; use `DropdownMenuSub`, `DropdownMenuSubTrigger`, `DropdownMenuPortal`, and `DropdownMenuSubContent` for module children. Base UI owns submenu preview, arrow-key navigation, Escape behavior, focus restoration, scrolling, and collision positioning. Do not add a parallel roving-tabindex or hover implementation.

**Alternative considered:** Use command items with `router.push`. Rejected because it loses native anchor semantics such as copying a URL and opening in another tab.

### 4. Make first-level tabs URL-driven with one shared helper

Introduce a small client hook for URL-backed first-level tabs, backed by pure catalog helpers. It will:

- Read `tab` with `useSearchParams` and resolve it against the viewer's allowed tab IDs and the module default.
- Treat a missing, unknown, or unauthorized value as the authorized default without rendering the requested unauthorized panel.
- Clone current search parameters on tab activation, set `tab`, and call `router.push(..., { scroll: false })` so Back/Forward restores selections and unrelated parameters survive.
- Expose the effective tab to both the view and active-destination resolver, so an invalid URL cannot highlight a forbidden destination.

Wrap the URL-dependent inner views in local Suspense boundaries following `ScheduleView`; keep the page header or existing loading state as the fallback. Remove first-level `tab` from local state in Planning, Performance, Settings, and Bug Reports. Preserve all other local filters and selection state. Bug Reports' successful filing flow will navigate to `?tab=mine` through the same helper.

**Alternative considered:** Synchronize local state with an effect. Rejected because two sources of truth produce transient incorrect panels and fragile Back/Forward behavior.

### 5. Resolve current state by exact destination, not pathname prefix alone

Retain module-level prefix matching for ordinary child routes, but compare tab destinations by both pathname and effective `tab`. A tabless module URL resolves to its default destination. A route such as `/jobs/new` or `/shoptify/orders` matches only its own destination.

Only the exact destination link receives `aria-current="page"` and the non-color active treatment. Its parent submenu trigger receives a separate `data-current` styling hook; it does not claim to be the current page. The switcher uses `useSearchParams` inside a small Suspense boundary so the rest of the header need not suspend.

### 6. Reuse module translations and verify behavior at two levels

Destination descriptors reference existing module message keys wherever they exist; add only missing overview/navigation labels to both locale catalogs. Continue using `shell.apps.<code>.short` for parent module labels.

Unit tests will pin catalog order, exact hrefs, role filtering, default/invalid-tab resolution, and active-destination matching. Playwright page objects will target the dropdown rather than the Sheet. Browser coverage will exercise direct tab URLs, Back/Forward, role-hidden destinations, pointer and keyboard submenu use, Escape focus restoration, current state, both themes, and a 360px viewport.

## Risks / Trade-offs

- **Duplicated permission rules could expose unauthorized entries** → Generate both menu entries and allowed tab IDs from the same catalog and existing access helpers; test forbidden direct URLs as well as hidden menu items.
- **`useSearchParams` can suspend during prerender** → Use narrow Suspense boundaries and verify hydration plus navigation in development and production rendering paths.
- **Long nested menus can overflow phones** → Keep Base UI positioning, available-height scrolling, and collision handling; test long technical-role menus at 360px and enlarged text.
- **Every explicit tab change adds a history entry** → This is intentional for Back/Forward deep linking; unrelated filters remain unchanged and no history entries are added for invalid-URL fallback.
- **Current-page indication is inside a closed, unmounted menu** → The page header still identifies the screen; when the switcher opens, exact destination and parent module state are computed from the current URL.

## Migration Plan

1. Add the catalog, link primitive, and URL-backed tab helper with unit tests.
2. Convert the four tabbed module views, then replace the shell's two navigation presentations with the dropdown.
3. Update localized labels and browser tests, run frontend unit/lint checks and relevant Playwright suites, then run the broader frontend regression suite.
4. Deploy frontend-only. Existing module URLs and bookmarks keep their defaults; no data migration is required.
5. Roll back by reverting the frontend change. Previously shared `?tab=` URLs remain valid module URLs and simply return to default-tab behavior after rollback.
