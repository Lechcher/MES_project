# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
