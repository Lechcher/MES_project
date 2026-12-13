# Proposal

## Why

The authenticated topbar duplicates the application list across an inline desktop row and a mobile drawer, consuming scarce header space while still requiring users to open a module before reaching its tabs or child screens. A single compact app switcher with direct module destinations will reduce header congestion and make every permitted module destination reachable from any authenticated screen.

## What Changes

- Replace the inline application-link row and mobile navigation Sheet with one shadcn `DropdownMenu` app switcher available at every viewport width.
- Keep Home as a direct menu item and place module destinations in `DropdownMenuSub` groups; modules without child destinations remain direct items.
- Expose existing first-level module tabs, child routes, and create actions directly from the switcher, while preserving the current app-, tab-, and action-level role gates.
- Add shareable `?tab=` deep links for the state-only tabs in Planning, Performance, Settings, and Bug Reports. Existing module URLs continue to open their current default tabs; unknown or unauthorized tab values fall back safely to an authorized default.
- Preserve current-screen indication, localized labels, keyboard and pointer operation, focus restoration, viewport collision handling, and the existing account, notification, language, theme, and skip-link controls.
- Leave the authorization matrix, backend API, record-specific pages, filters, Jobs Board/List layout switcher, and tabs nested inside another tab unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `frontend/app-shell`: Change the top navigation from responsive inline links plus a drawer to one nested dropdown app switcher, and require direct, role-filtered deep links to module destinations with current-screen indication.

## Impact

- **Frontend shell:** `frontend/src/components/shell/app-nav.tsx` and the shared navigation model in `frontend/src/lib/mes/navigation.ts`.
- **Deep-linked module views:** Planning, Performance, Settings, and Bug Reports views will synchronize their first-level tabs with the URL; existing route-based Jobs and shoptify destinations will join the same navigation catalog.
- **Localization:** Existing module labels will be reused where possible, with any missing navigation labels added to `frontend/messages/en.json` and `frontend/messages/vi.json`.
- **Tests:** Navigation unit tests, the shell Playwright page object, and shell/module end-to-end coverage will be updated for nested menus, role filtering, deep links, keyboard interaction, and narrow viewports.
- **Dependencies and backend:** No new dependency is required; the installed shadcn/Base UI dropdown primitives already include submenu support. No backend or GraphQL contract change is expected.
