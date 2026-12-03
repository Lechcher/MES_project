# Proposal

## Why

The menu bot currently puts every authorized feature on one flat keyboard and executes the feature immediately on the first tap. As the command surface grows, that layout is harder to scan, gives users no place to discover related actions or command arguments, and makes destructive sign-out as easy to trigger as a read-only view.

## What Changes

- Add a command-specific submenu for every existing main-menu entry: Dashboard, Profile, Tickets, Projects, Notifications, Audit log, Server status, New ticket, Help, and Sign out. Entries that currently have only one action still use the same consistent submenu pattern.
- Give each submenu a clear title, short usage guidance, role-appropriate action buttons, and a way back to the main menu. Related actions are grouped together; for example, Tickets combines ticket listing, search guidance, and ticket creation when the viewer may create tickets.
- Keep menu navigation in the callback message where possible, while feature results remain normal bot replies. Action buttons continue to invoke the same helpers as their slash-command counterparts rather than duplicating domain behavior.
- Re-evaluate the linked viewer and authorization on every navigation or action callback. Unauthorized entries stay hidden, manually crafted or stale callbacks cannot bypass the existing command gates, and every callback is acknowledged exactly once.
- Add an explicit confirmation step to the keyboard-driven Sign out flow. Existing slash commands, including `/logout`, keep their current behavior and remain available alongside the menus.
- Preserve useful callbacks from keyboards sent before this change and provide a safe response to unknown or stale navigation actions.
- Keep search arguments in the existing `/tickets [search]` and `/projects [search]` commands for this change; the submenus explain those commands but do not add another conversational input state. The AI chat bot, shared login/link model, notification push, domain queries, and ticket-creation flow are unchanged.

This change builds on `split-telegram-bot-ai-and-menu`, whose inline-keyboard menu is implemented but not yet archived.

## Capabilities

### New Capabilities

None. Hierarchical navigation is part of the existing Telegram bot capability, not a separate system capability.

### Modified Capabilities

- `core/telegram-bot`: the signed-in help and inline-keyboard requirements now cover command-specific submenus, consistent Back/Main menu navigation, role-checked leaf actions, callback compatibility, and confirmation for keyboard-driven sign-out while preserving all slash commands.

## Impact

- **Backend**: primarily `backend/src/telegram/menu.ts` for panel rendering, callback routing, and navigation; small supporting changes may be needed in `backend/src/telegram/render.ts` or command composition, while existing command helpers remain the feature execution boundary.
- **Tests**: expand `backend/src/telegram/menu.test.ts` and the real grammY chain tests in `backend/src/telegram/chain.test.ts` for panel layouts, role changes, navigation, legacy/invalid callbacks, action parity, acknowledgement counts, and sign-out confirmation.
- **Documentation**: update the menu description in `TELEGRAM_BOT_ARCHITECTURE.md` and relevant development guidance so the command hierarchy and compatibility rules are discoverable.
- **Compatibility**: no slash-command removal, shared-session change, AI-bot change, database migration, GraphQL contract change, frontend change, or new dependency.
