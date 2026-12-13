# frontend/app-shell Specification

## Purpose

The frame around every screen: demo sign-in offering one account per role, the role-gated Home Page Dashboard app launcher, the global layout applying the current DESIGN.md light IBM Carbon theme, and role-aware navigation across the MES apps.

## Requirements

### Requirement: Authenticated sign-in and session
The system SHALL authenticate users with their email and password or their user code and password, establish a session for the authenticated viewer, protect app routes, and clear the viewer on sign-out.

#### Scenario: Successful sign-in
- **WHEN** a user submits valid credentials
- **THEN** the authenticated viewer is established and the role-aware dashboard opens

#### Scenario: Sign in with a user code
- **WHEN** a user submits a valid user code and password
- **THEN** the authenticated viewer is established and the role-aware dashboard opens

#### Scenario: Protected route without a session
- **WHEN** an unauthenticated user opens an app route
- **THEN** the user is redirected to sign-in

#### Scenario: Sign out
- **WHEN** the viewer signs out
- **THEN** the session is ended and the sign-in page opens

#### Scenario: Unknown identifier fails neutrally
- **WHEN** a user submits an identifier that is neither a known email nor a known user code
- **THEN** the sign-in fails with the same invalid-credentials error a wrong password produces

### Requirement: Home Page Dashboard app launcher
The dashboard SHALL render Jobs, Planning, and Performance for every role; Settings for `SUPER_ADMIN` and `TECH_LEAD` with all menus and for `HR_MANAGER` with User Directory only; Audit Log only for `SUPER_ADMIN` and `TECH_LEAD`; and the shoptify app for every role granted commerce access by the permission matrix. Each app's entry SHALL follow the viewer's effective permissions for that module.

#### Scenario: Employee launcher
- **WHEN** an `EMPLOYEE` views the dashboard
- **THEN** entries for Jobs, Planning, and Performance are shown, and no Settings, Audit Log, or shoptify entry appears

#### Scenario: HR launcher
- **WHEN** an `HR_MANAGER` views the dashboard
- **THEN** Jobs, Planning, Performance, and Settings entries appear, Settings leads only to the User Directory, and Audit Log and shoptify are absent

#### Scenario: Admin launcher
- **WHEN** a `SUPER_ADMIN` or `TECH_LEAD` views the dashboard
- **THEN** all five apps appear, including Audit Log, and the shoptify app appears for every role granted commerce access

#### Scenario: Commerce-granted launcher
- **WHEN** a viewer whose role is granted commerce access views the dashboard
- **THEN** the shoptify entry appears with its name and description, and no shoptify entry appears for a viewer whose role is not granted commerce access

#### Scenario: A matrix change moves the launcher
- **WHEN** an administrator grants the audit-log module view permission to a custom role
- **THEN** a viewer holding only that role sees the Audit Log entry on the dashboard without a deployment

### Requirement: Global layout applies the DESIGN.md theme
Every screen SHALL follow the IBM Carbon direction in `DESIGN.md`: light theme by default — white surfaces, charcoal ink, a single IBM Blue `#0f62fe` accent, flat-square corners, hairline borders, and IBM Plex Sans typography — and the IBM Carbon Gray 100 dark theme when the viewer's theme preference selects dark. Shared layout and semantic state colors SHALL remain consistent across apps in both themes, and where `AGENTS.md` still summarises the theme as dark, `DESIGN.md` is authoritative.

#### Scenario: Theme conformance
- **WHEN** any screen renders in either theme
- **THEN** the screen uses that theme's canvas and ink from `DESIGN.md` — white canvas and charcoal ink under light, the Carbon Gray 100 values under dark — with IBM Blue accents, flat-square corners, and IBM Plex Sans typography

#### Scenario: Footer inversion
- **WHEN** the footer renders on any screen in either theme
- **THEN** it uses an inverse charcoal surface with inverse ink while remaining distinguishable from the page canvas of the active theme

### Requirement: Top navigation with app switcher and user menu
The top navigation SHALL provide one app switcher containing the dashboard and only apps the viewer's role may access, show the viewer's name, role, and department, and offer sign-out. The same switcher SHALL be available at every viewport width as a dismissible, keyboard-operable, scrollable dropdown with an accessible trigger name.

#### Scenario: Nav shows only permitted apps
- **WHEN** an `EMPLOYEE` opens the app switcher
- **THEN** Home, Jobs, Planning, Performance, Settings, Telegram, and Bug Reports are offered, while Audit Log and shoptify are absent

#### Scenario: Technical role sees Audit Log
- **WHEN** a `TECH_LEAD` opens the app switcher
- **THEN** Audit Log is listed with the other permitted apps, and the shoptify app is listed only when that role is granted commerce access

#### Scenario: Sign out
- **WHEN** the viewer signs out from the user menu
- **THEN** the viewer's session is ended and the sign-in page opens

#### Scenario: Narrow viewport reaches every app
- **WHEN** the authenticated shell renders on a desktop, tablet, or phone viewport
- **THEN** the same app switcher is available and no separate inline application-link row or navigation drawer is required

#### Scenario: Collapsed panel dismisses
- **WHEN** the viewer opens the app switcher and then presses Escape or activates content outside it
- **THEN** the dropdown closes and focus returns to its trigger

#### Scenario: Phone retains header controls
- **WHEN** the authenticated shell renders on a phone-width viewport
- **THEN** the app switcher, notifications, language selector, theme selector, and account menu remain reachable without horizontal overflow

### Requirement: In-app header renders role-appropriate tabs and actions
Each app SHALL render an app header with the app name and its tabs and action buttons, and SHALL hide any tab, column, or action the viewer's role must not see (Layer-2 rendering), rather than disabling it.

#### Scenario: Role-hidden tab
- **WHEN** an `EMPLOYEE` opens the Planning app
- **THEN** the Approval Board tab is not rendered

### Requirement: The user dropdown trigger names the viewer's code
The navigation's user dropdown trigger SHALL show the viewer's user code beside their name, so the account in use is identifiable at a glance.

#### Scenario: Code beside the name
- **WHEN** a signed-in viewer sees the navigation's user dropdown trigger
- **THEN** their user code is shown beside their full name

#### Scenario: Every role sees their own code
- **WHEN** a viewer of any role signs in
- **THEN** the trigger shows that viewer's own code

### Requirement: Navigation indicates the current screen
When the app switcher is open, the top navigation SHALL mark the current destination link with `aria-current="page"` and a visual treatment that is not conveyed by color alone and keeps at least 3:1 contrast with the menu surface in both themes. A nested destination SHALL also identify its parent module as current.

#### Scenario: Current screen is indicated
- **WHEN** the viewer opens the app switcher on any app screen
- **THEN** that screen's destination link carries `aria-current="page"` and a visual active treatment that remains distinguishable without color

#### Scenario: Nested destination is indicated
- **WHEN** the viewer opens the app switcher on a module child route or a deep-linked tab
- **THEN** the exact child route or tab link is current and its parent module has a current-module treatment

#### Scenario: Module root identifies its default destination
- **WHEN** the viewer opens the app switcher on a module root that opens a default tab
- **THEN** that default destination is current rather than every destination in the module

### Requirement: Compact header on phone widths
The header SHALL not overflow on phone widths: the account-menu trigger SHALL collapse to an icon-only control with an accessible name below the small breakpoint, the viewer's name and role remaining available from its menu, and a skip link to the main content SHALL be the first focus stop of the authenticated tree.

#### Scenario: Header fits a phone
- **WHEN** the authenticated shell renders on a phone-width viewport
- **THEN** the header shows no horizontal overflow and the account-menu trigger is an icon-only control with an accessible name

#### Scenario: Skip link precedes navigation
- **WHEN** a keyboard user tabs from the top of any authenticated screen
- **THEN** the first focus stop is a skip link that moves focus to the main content

### Requirement: Document declares the active locale
The document element SHALL declare the viewer's active locale as its language before first paint — written from the locale cookie the way the theme class is — so that no frame declares the wrong language and hydration reports no mismatch.

#### Scenario: Document language follows the viewer's locale
- **WHEN** a viewer whose interface language is Vietnamese opens any screen
- **THEN** the document element declares Vietnamese as its language before first paint, with no hydration mismatch and no frame declaring English

### Requirement: Native controls follow the active theme
The layout SHALL theme browser-generated controls — the declared color scheme, accent color, and text selection — to the active theme, and every screen SHALL remain complete and unclipped when the operating system's text scale is enlarged to 200% of its default size.

#### Scenario: Native controls follow the active theme
- **WHEN** any screen renders in either theme
- **THEN** browser-generated controls on that screen — native form controls, scrollbars, and text selection — use the color scheme and accent of the active theme

#### Scenario: Layout survives enlarged text
- **WHEN** any screen renders with the operating system's text scale at 200%
- **THEN** no content is clipped and no control is pushed out of the layout's containing regions

### Requirement: The shell offers the bug reports app
The dashboard launcher and the top navigation SHALL offer a Bug Reports app to every signed-in role at its own route — opening the report form and the caller's own reports for every role, and the review history only where review permissions hold — labeled in both interface languages.

#### Scenario: Every role is offered the app
- **WHEN** a signed-in user of any role opens the dashboard
- **THEN** the Bug Reports app is offered, and activating it opens the bug reports route

#### Scenario: The review history follows permissions
- **WHEN** the bug reports route renders for a `TECH_LEAD`
- **THEN** it offers the review history, and when it renders for an `EMPLOYEE` it does not

#### Scenario: Navigation marks the current screen
- **WHEN** a viewer is on the bug reports route
- **THEN** the Bug Reports navigation link is marked current

### Requirement: The header carries the notifications entry
The authenticated header SHALL render a notifications trigger beside the account controls on every authenticated screen, at every viewport width, carrying the viewer's unread count and leading to the viewer's inbox. Below the small breakpoint the trigger SHALL be an icon-only control with an accessible name, consistent with the account trigger, and the header SHALL keep no horizontal overflow with it present.

#### Scenario: The trigger is always present
- **WHEN** a signed-in viewer of any role opens any authenticated screen at any viewport width
- **THEN** the header shows the notifications trigger with the viewer's unread count, and activating it leads to the viewer's inbox

#### Scenario: Phone widths keep the header fitting
- **WHEN** the authenticated shell renders on a phone-width viewport
- **THEN** the notifications trigger is an icon-only control with an accessible name and the header still shows no horizontal overflow

#### Scenario: Every role has the same entry
- **WHEN** viewers of different roles sign in
- **THEN** each sees their own notifications trigger showing their own unread count, with no role's items visible to another

### Requirement: Nested app switcher reaches module destinations
The app switcher SHALL expose existing first-level module tabs, child routes, and create actions through nested submenus. Home and modules without child destinations SHALL be direct items, and every destination SHALL open directly without passing through another module screen.

#### Scenario: Home and single-destination modules are direct items
- **WHEN** a viewer opens the app switcher
- **THEN** Home, Telegram, and Audit Log where permitted are direct destination items rather than empty submenus

#### Scenario: Jobs destinations follow create permission
- **WHEN** a viewer who may create tickets opens the Jobs submenu
- **THEN** the Jobs overview and Create Ticket destinations are available, while a viewer without create permission is not offered Create Ticket

#### Scenario: Planning destinations follow approval permission
- **WHEN** a viewer opens the Planning submenu
- **THEN** Schedule, Leave Requests, Attendance & Balances, and Create Leave Request are available, and Approval Board is present only for a role that may see it

#### Scenario: Performance destinations follow violation permission
- **WHEN** a viewer opens the Performance submenu
- **THEN** Personal KPI Dashboard and Audit chart and table are available, and Violation tickets is present only for a role that may file or review violations

#### Scenario: Settings destinations follow menu permission
- **WHEN** a viewer opens the Settings submenu
- **THEN** only the Settings menus available to that role are offered, including Account for every signed-in role and the technical menus only where permitted

#### Scenario: shoptify destinations open directly
- **WHEN** a commerce-granted viewer opens the shoptify submenu
- **THEN** Stores, Orders, Catalog, Customers, Finance, and Automation link directly to their respective screens

#### Scenario: Bug Reports destinations follow review permission
- **WHEN** a viewer opens the Bug Reports submenu
- **THEN** Report an error and My reports are available, and Review history is present only for a role that may review reports

### Requirement: First-level module tabs are deep-linkable
Planning, Performance, Settings, and Bug Reports SHALL represent their selected first-level tab in the URL's `tab` query parameter. A direct URL SHALL restore that tab after reload and browser navigation without changing the existing default when the parameter is absent.

#### Scenario: Direct tab URL restores the selected screen
- **WHEN** a viewer opens a module URL with an authorized `tab` value
- **THEN** the requested tab is selected and its content is rendered

#### Scenario: Tab activation updates the shareable URL
- **WHEN** a viewer selects another first-level tab
- **THEN** the URL's `tab` value identifies that tab and existing unrelated query parameters are preserved

#### Scenario: Browser history restores the tab
- **WHEN** a viewer navigates between tabs and then uses browser Back or Forward
- **THEN** the tab associated with the restored URL is selected

#### Scenario: Missing tab keeps the existing default
- **WHEN** a viewer opens Planning, Performance, Settings, or Bug Reports without a `tab` value
- **THEN** the module selects the same default tab it used before deep linking was introduced

#### Scenario: Invalid or unauthorized tab falls back safely
- **WHEN** a viewer opens a URL whose `tab` value is unknown or not permitted for that role
- **THEN** an authorized default tab is selected and no unauthorized tab content or navigation item is rendered
