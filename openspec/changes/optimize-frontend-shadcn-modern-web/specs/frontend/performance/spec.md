## ADDED Requirements

### Requirement: Performance tab rows fit narrow viewports

The Performance screen's tab rows SHALL stay operable on narrow viewports: a
row whose labels do not fit SHALL scroll inside the tab list rather than push
the page into horizontal scrolling, and the selected tab SHALL stay visible and
reachable while the row scrolls.

#### Scenario: Tab row scrolls instead of widening the page

- **WHEN** the Performance screen renders on a phone-width viewport
- **THEN** the document does not scroll horizontally and each tab row scrolls
  within its own list

#### Scenario: Selected tab stays reachable

- **WHEN** the viewer scrolls a tab row on a narrow viewport
- **THEN** the tab for the visible section remains visible and selectable at
  every scroll position