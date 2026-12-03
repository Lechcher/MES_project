# Spec Delta

## MODIFIED Requirements

### Requirement: Show the signed-in commands on /help

A linked viewer's /help SHALL list the signed-in surface — the commands their roles unlock — instead of the login instructions, on the menu bot as the main inline-keyboard menu. Every main-menu entry SHALL lead to its command-specific submenu. An unlinked chat's /help SHALL keep showing the login instructions.

#### Scenario: Help after login
- **WHEN** a linked viewer sends /help on the menu bot
- **THEN** the bot lists the signed-in commands available to that viewer, with the matching main-menu buttons

#### Scenario: Help before login
- **WHEN** an unlinked chat sends /help
- **THEN** the bot replies with the login instructions

#### Scenario: Slash commands remain discoverable
- **WHEN** a linked viewer opens the signed-in help or a command submenu
- **THEN** the bot keeps the relevant slash command and any supported arguments visible beside the button-based flow

### Requirement: Confirm the sign-out when ending the session

Ending the bot session SHALL revoke the link and reply with a confirmation that states the outcome: which account was signed out, that the chat can no longer reach the system, and how to sign back in. Because the link is shared, signing out on one bot SHALL end the session on both. The keyboard-driven Sign out entry SHALL require explicit confirmation before revocation; the `/logout` slash command SHALL retain its immediate behavior.

#### Scenario: Logout confirms the outcome
- **WHEN** a linked viewer ends the bot session with /logout or confirms the keyboard Sign out action
- **THEN** the bot revokes the link and confirms the sign-out, naming the account that was signed out and how to sign back in

#### Scenario: Logout when not signed in
- **WHEN** a chat with no active link ends the bot session
- **THEN** the bot states that the chat is not signed in and changes nothing

#### Scenario: Sign-out applies to both bots
- **WHEN** a linked viewer signs out on either bot
- **THEN** the other bot treats that Telegram identity as unlinked on its next message

#### Scenario: Keyboard sign-out asks first
- **WHEN** a linked viewer opens the Sign out submenu
- **THEN** the bot offers Confirm and Main menu choices without revoking the link

#### Scenario: Keyboard sign-out is cancelled
- **WHEN** a linked viewer leaves the Sign out submenu without confirming
- **THEN** the link remains active and no sign-out confirmation is sent

## ADDED Requirements

### Requirement: Navigate command-specific submenus

The menu bot SHALL provide a submenu for every authorized main-menu entry. Main-menu taps SHALL open navigation panels; only leaf action buttons SHALL execute features. Every submenu SHALL provide usage guidance and a Main menu action.

#### Scenario: A main-menu entry opens its submenu
- **WHEN** a linked viewer taps Dashboard, Profile, Tickets, Projects, Notifications, Audit log, Server status, New ticket, Help, or Sign out
- **THEN** the bot shows that command's submenu without executing its feature

#### Scenario: A submenu returns to the main menu
- **WHEN** a linked viewer taps Main menu from any submenu
- **THEN** the bot shows the role-appropriate main menu and executes no feature

#### Scenario: A leaf action runs the existing feature
- **WHEN** a linked viewer taps an action inside a submenu
- **THEN** the bot produces the same feature result as the corresponding slash command and does not duplicate the reply

#### Scenario: Related ticket actions stay together
- **WHEN** a viewer who may create tickets opens the Tickets submenu
- **THEN** the bot offers ticket listing and creation actions and shows the `/tickets [search]` usage

#### Scenario: Single-action commands use the same pattern
- **WHEN** a linked viewer opens a command with only one current feature action
- **THEN** the bot still shows its guidance, that action, and Main menu rather than executing it from the main menu

### Requirement: Authorize submenu navigation and actions

Submenu visibility and execution SHALL use the viewer's current command permissions. The bot SHALL re-authorize every callback and SHALL NOT trust a previously rendered keyboard or callback data as proof of access.

#### Scenario: Submenus follow the viewer's roles
- **WHEN** a linked viewer opens the main menu or any submenu
- **THEN** only navigation entries and leaf actions their roles unlock are shown

#### Scenario: A forged action callback is refused
- **WHEN** a linked viewer submits a callback for a feature their roles do not permit
- **THEN** the bot refuses the action and returns no protected data

#### Scenario: Permissions change after a keyboard is sent
- **WHEN** a viewer taps an old keyboard after their roles or link status changed
- **THEN** the bot applies the current permissions instead of those used to render that keyboard

#### Scenario: An unlinked chat taps a submenu button
- **WHEN** a chat with no active link taps any navigation or action button
- **THEN** the bot refuses through the authentication guard and executes nothing

### Requirement: Keep submenu callbacks reliable and compatible

Every menu callback SHALL be acknowledged exactly once. Keyboards sent before submenus are introduced SHALL retain useful navigation, while unknown or stale callbacks SHALL fail safely without running a feature.

#### Scenario: Navigation and action taps are acknowledged
- **WHEN** a linked viewer taps a navigation button or a leaf action
- **THEN** the bot acknowledges that callback exactly once, including when the feature fails

#### Scenario: A legacy feature callback opens its submenu
- **WHEN** a linked viewer taps a button on a keyboard sent before this change
- **THEN** the bot resolves the legacy callback to the matching submenu instead of reporting an unknown action

#### Scenario: Legacy sign-out remains safe
- **WHEN** a linked viewer taps Sign out on a legacy keyboard
- **THEN** the bot opens the confirmation submenu and does not revoke the link before confirmation

#### Scenario: An unknown callback is harmless
- **WHEN** a linked viewer submits an unrecognized or obsolete menu callback
- **THEN** the bot acknowledges it, explains that the entry is unavailable, and performs no domain read or write
