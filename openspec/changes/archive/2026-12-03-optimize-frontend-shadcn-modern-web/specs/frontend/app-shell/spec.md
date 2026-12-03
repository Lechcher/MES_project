## MODIFIED Requirements

### Requirement: Top navigation with app switcher and user menu
The top navigation SHALL list the dashboard and only apps the viewer's role may access, show the viewer's name, role, and department, and offer sign-out. The same list SHALL be reachable at every viewport width — inline when the header row fits, and behind a trigger with an accessible name that opens a dismissible, keyboard-operable, scrollable panel when it does not.

#### Scenario: Nav shows only permitted apps
- **WHEN** an `EMPLOYEE` opens the top navigation
- **THEN** only the dashboard, Jobs, Planning, and Performance are listed

#### Scenario: Technical role sees Audit Log
- **WHEN** a `TECH_LEAD` opens the top navigation
- **THEN** Audit Log is listed with the other permitted apps

#### Scenario: Sign out
- **WHEN** the viewer signs out from the user menu
- **THEN** the viewer's session is ended and the sign-in page opens

#### Scenario: Narrow viewport reaches every app
- **WHEN** the authenticated shell renders on a viewport narrower than the medium breakpoint
- **THEN** a navigation trigger with an accessible name opens a panel listing the same dashboard and permitted apps the wide layout shows inline

#### Scenario: Collapsed panel dismisses
- **WHEN** the viewer opens the collapsed navigation panel and then presses Esc or activates content outside it
- **THEN** the panel closes and focus returns to the trigger that opened it

## ADDED Requirements

### Requirement: Navigation indicates the current screen
The top navigation SHALL mark the current screen's link with `aria-current="page"` and a visual treatment that is not conveyed by color alone and keeps at least 3:1 contrast with the navigation surface in both themes.

#### Scenario: Current screen is indicated
- **WHEN** the viewer opens any app screen
- **THEN** that screen's link in the navigation carries `aria-current="page"` and a visual active treatment that remains distinguishable without color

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