# Spec Delta

## ADDED Requirements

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