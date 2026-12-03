# Spec Delta

## ADDED Requirements

### Requirement: Task editor time controls stay inside their column
The task editor's time controls SHALL fit the grid column that owns them: a
control sharing a row with another control SHALL yield space to it so the row
never overflows its column, and no control SHALL render on top of a control
belonging to a neighbouring column. This SHALL hold for every ticket category
and at every editor width, including the single-column form of a narrow
window.

#### Scenario: Day picker and its shift button share one column
- **WHEN** a writer opens the task editor for a `DAILY` or `MULTI_DAY` ticket
- **THEN** the day picker shrinks to the space left by its day-shift button and the shift button's box stays inside the same column as the picker, with a visible gap between them

#### Scenario: Shift button clears the neighbouring column's readout
- **WHEN** the editor renders a `DAILY` ticket, whose neighbouring column states that only a multi-day task has an end day
- **THEN** the "Previous day" (and "Next day") button's box does not intersect the neighbouring column's text, which stays fully readable

#### Scenario: Hourly row keeps three separate columns
- **WHEN** the editor renders an `HOURLY` ticket
- **THEN** the day picker, its shift button, the start hour and the end hour each stay inside their own column and no two of them intersect, even though the three columns are narrower than the two-column categories

#### Scenario: Controls still fit in the single-column form
- **WHEN** the editor is opened in a window narrow enough that its form renders one column per control
- **THEN** each control still fits its column and no day-shift button overflows into the next row