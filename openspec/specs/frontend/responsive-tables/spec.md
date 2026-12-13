## Purpose

The shared table primitive's behavior: semantic table markup, a focusable and
named overflow region, a sticky column header, and a narrow-container stacked
layout that keeps each cell labelled with its column header.

## Requirements

### Requirement: Shared table renders semantic markup

The shared table component SHALL render a real `<table>` with `<thead>`,
`<tbody>`, and header cells scoped to their columns, so the header association of
every cell is available to assistive technology and to the stacked layout.

#### Scenario: Header cells are scoped to columns

- **WHEN** any app screen renders a list through the shared table component
- **THEN** the markup carries `<thead>` with column header cells and a `<tbody>`
  whose data rows relate to those headers

#### Scenario: Table renders its caption when one is provided

- **WHEN** a screen provides a caption for a table
- **THEN** the caption is rendered as the table's accessible name and remains
  associated with the table in the stacked layout

### Requirement: Table overflow region is focusable and named

The shared table component SHALL wrap the table in a scroll container that is
reachable by keyboard (`tabindex="0"`), exposed as a named region
(`role="region"` with the table's accessible name), and scrollable
independently of the page.

#### Scenario: Keyboard user scrolls a wide table

- **WHEN** a keyboard user tabs to a table that overflows its container
- **THEN** the overflow region takes focus and arrow keys scroll the table
  horizontally

#### Scenario: Screen reader announces the region

- **WHEN** a screen-reader user moves through a screen containing a wide table
- **THEN** the overflow region is announced as a region named after the table,
  not as an unnamed generic container

### Requirement: Column header stays visible while scrolling

The shared table component SHALL keep the column header row visible while the
page scrolls through a long table, parked below the shell navigation, with an
opaque background in the active theme, and without covering row content.

#### Scenario: Header stays visible as the page scrolls

- **WHEN** the viewer scrolls a long table
- **THEN** the column header row remains visible below the navigation with an
  opaque background in the active theme and does not cover row content

### Requirement: Narrow container stacks rows into labelled cards

The shared table component SHALL restack its rows into per-row cards when the
table's own container is narrower than a legible multi-column width, measured
with a container query, hiding the column header row and labelling each cell
with its column header's text.

#### Scenario: Table stacks on a narrow container

- **WHEN** a table renders inside a container narrower than the stacked
  threshold
- **THEN** each row displays as a card, the column header row is hidden from
  layout and from assistive technology, and every cell carries its column
  header's text as a visible label

#### Scenario: Container grows back

- **WHEN** the same table's container widens past the stacked threshold
- **THEN** the table returns to its multi-column layout with the column header
  row visible

### Requirement: Long cell text stays legible

The shared table component SHALL keep a long cell's text on one line rather
than letting the column shrink below legibility or wrapping the row out of
shape; the extra width belongs to the focusable overflow region, which scrolls
to reveal the full value.

#### Scenario: Long text stays on one line and reachable

- **WHEN** a cell's text exceeds its column's width
- **THEN** the text stays on one line and the full value stays reachable by
  scrolling the table's overflow region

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