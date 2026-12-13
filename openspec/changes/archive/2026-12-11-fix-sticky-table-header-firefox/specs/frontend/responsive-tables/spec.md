# Spec Delta

## ADDED Requirements

### Requirement: Column header parks identically in every supported browser

The shared table component SHALL park the column header row below the shell
navigation while the page scrolls through a long table, with the same visible
result in every supported browser (Chromium, Firefox, and WebKit): the header
SHALL NOT cover any part of the first data row at any scroll position, the
table's layout SHALL NOT shift when the header parks, and the header cells
SHALL paint with the active theme's opaque background in whichever mechanism
the component uses.

#### Scenario: Firefox keeps the header above the first row

- **WHEN** a viewer opens any screen's table in Firefox at the top of the page
- **THEN** the column header row sits entirely above the first data row, and no part of the first row is covered

#### Scenario: Every browser parks on scroll alike

- **WHEN** the viewer scrolls a long table in any supported browser
- **THEN** the column header row parks directly below the shell navigation with its opaque background in the active theme, and the rows scroll beneath it without any of their content showing through

#### Scenario: Parking causes no layout shift

- **WHEN** the header parks and later releases while the viewer scrolls
- **THEN** the table's rows hold their positions — the first row neither jumps under the header nor leaves a gap where it was

#### Scenario: The header releases at the table's end

- **WHEN** the viewer scrolls to the last rows of a long table
- **THEN** the header releases its parked position rather than floating past the table's final row

#### Scenario: Parking is suspended in the stacked layout

- **WHEN** a table's own container is narrower than the stacked threshold
- **THEN** the header row is hidden with the rest of the column layout, and no parked header overlays the stacked cards