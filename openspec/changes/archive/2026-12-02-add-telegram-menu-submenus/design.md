# Design

## Context

See `proposal.md` for motivation and `specs/core/telegram-bot/spec.md` for the behavior contract. The current `backend/src/telegram/menu.ts` exposes one flat keyboard: `menu:<action>` immediately calls the same helper as the matching slash command. The authentication guard already resolves a fresh `ViewerContext` for callback updates, and `chain.test.ts` can drive real grammY callbacks while capturing Bot API calls.

The implementation must preserve that helper reuse and the role gates while separating navigation from execution. `split-telegram-bot-ai-and-menu` is the applied baseline and must be archived before this change so the final specification has the correct ordering: the split introduces the flat keyboard, then this change refines it into navigation panels plus leaf actions.

## Goals / Non-Goals

**Goals:**

- A stateless, role-aware two-level menu with predictable Main menu navigation.
- One declarative definition of each command's visibility, guidance, and permitted actions.
- Backward compatibility for callbacks already sent by the flat keyboard.
- No changes to feature results, ticket drafts, shared authentication, or slash-command behavior.

**Non-Goals:**

- No conversational search state, pagination redesign, nested submenus beyond one command level, or persistent navigation session.
- No new domain operations or changes to existing feature-helper signatures solely to support rendering.
- No AI-chat, database, GraphQL, frontend, or dependency changes.

## Decisions

### 1. Use one panel model for the main menu and every command submenu

Keep menu construction in `telegram/menu.ts`, with pure panel/keyboard builders separated from callback side effects. A command definition supplies its panel title, slash-command guidance, visibility gate, and leaf actions. Both rendering and dispatch consult that definition, preventing a visible button and its handler from acquiring different gates.

The initial panel matrix is:

| Main entry | Submenu content and leaf actions |
| --- | --- |
| Dashboard | `/dashboard` guidance; Open dashboard |
| Profile | `/profile` guidance; View profile |
| Tickets | `/tickets [search]` guidance; List tickets; Start new ticket only for ticket creators |
| Projects | `/projects [search]` guidance; List projects |
| Notifications | `/notifications` guidance; Latest notifications |
| Audit log | `/audit` guidance; Recent entries |
| Server status | `/status` guidance; Current status |
| New ticket | `/newticket` and `/cancel` guidance; Start guided creation |
| Help | Signed-in command reference and AI-chat direction; Main menu |
| Sign out | Shared-session warning; Confirm sign out; Main menu cancels |

Tickets and New ticket deliberately reuse the same creation leaf. Search remains explanatory text, not a new pending-input mode. Help is itself the reference panel and needs no redundant “open help” leaf.

- **Alternative — only add submenus where several actions exist:** rejected because the requested interaction is consistent for every main command, and a single pattern is easier to learn and test.
- **Alternative — group commands into new categories:** rejected because it would remove the direct relationship between each existing command and its submenu.

### 2. Encode navigation and execution explicitly in callback data

Use short, bounded, static callback values under the existing `menu:` namespace:

- `menu:open:<command>` opens a command submenu.
- `menu:run:<action>` executes a leaf action.
- `menu:main` restores the main menu.

No user input, record identifier, role, or searchable text enters callback data. The existing flat values `menu:dashboard`, `menu:profile`, and the other legacy actions map to `open` operations. In particular, legacy `menu:logout` opens the confirmation panel rather than revoking immediately. Unknown values produce one callback alert and no domain call.

- **Alternative — persist a menu stack per chat:** rejected; callback-encoded destinations are sufficient for one level and continue to work after restarts and on older messages.
- **Alternative — preserve legacy callbacks as immediate executions:** rejected because it would bypass the new confirmation for old Sign out buttons and make old and new keyboards behave inconsistently.

### 3. Edit navigation panels in place; leave feature results as replies

`/start` and `/help` send a fresh main-menu message. Navigation callbacks edit that message's text and inline keyboard into the requested panel. Main menu edits the same message back to the root. Leaf actions continue to call `replyTickets`, `replyProjects`, `replyProfile`, `showDashboard`, `beginNewTicket`, and the other existing helpers, so their results arrive as normal replies and the submenu remains available above the result.

Telegram's harmless “message is not modified” result is treated as an idempotent navigation success, which covers repeated/double taps. Other edit failures follow the existing bot error boundary; the callback acknowledgement still occurs exactly once.

- **Alternative — send a new message for every navigation step:** rejected because it creates avoidable chat noise.
- **Alternative — replace the menu with feature output:** rejected because feature helpers currently own replies, and preserving them avoids a broad rendering refactor and keeps the navigation control available.

### 4. Apply authorization at render time and again at dispatch time

The guard remains the identity boundary. For every linked callback, panel visibility is recomputed from `ctx.viewerContext` using the current `authorize()` operation or `TICKET_CREATORS` role check. A forbidden panel or forged leaf callback is refused before its feature helper runs. The existing helper remains a second authorization boundary for domain reads and writes.

`/help` still resolves the viewer through the existing pre-login-compatible `replySignedInMenu` path; callback handlers use the guard-provided context. No role information is accepted from callback data.

- **Alternative — rely only on hidden buttons and helper checks:** rejected because hidden buttons do not prevent handcrafted callbacks, and helper-only checks would still expose restricted navigation content.

### 5. Keep sign-out confirmation inside the menu layer

Opening Sign out performs no mutation. Its confirmation leaf is the only keyboard action that calls `signOut`; Main menu simply abandons the panel. The `/logout` command continues to call `signOut` immediately. After a confirmed sign-out, any further tap on the now-stale panel is rejected by the shared authentication guard, and the other bot loses the session through the existing shared link.

No new confirmation state is stored: the explicit `menu:run:logout` callback is the confirmation.

### 6. Extend the real-chain test harness rather than testing only keyboard objects

Pure menu tests cover the panel matrix, role-specific entries, guidance, callback namespacing, and legacy mapping. The chain harness additionally captures `editMessageText` and its markup so it can distinguish navigation edits from feature `sendMessage` results.

Real composed-bot tests cover main → submenu → Main menu, leaf-action parity with slash commands, all legacy callbacks, unknown callbacks, forged restricted actions, role changes, unlinked taps, exactly-once acknowledgement (including failures), Sign out confirm/cancel, and unchanged ticket-draft/text behavior. Existing tests that expect a flat `menu:profile` or `menu:dashboard` tap to execute immediately are moved to their `menu:run:*` equivalents; separate compatibility tests pin the new legacy behavior.

## Risks / Trade-offs

- **Single-action features now need one extra tap.** → The trade-off is accepted for consistent navigation and visible command guidance; the primary action is always the first submenu button.
- **Several historical menu messages can remain open in one chat.** → Stateless callbacks make this safe; every tap re-resolves the viewer and permissions instead of trusting the message's age.
- **Repeated taps can attempt an identical edit.** → Treat Telegram's not-modified response as a no-op and keep exactly-once acknowledgement.
- **Render-time and dispatch-time gates could drift.** → Derive both from the same command definitions and retain the existing feature helper as defense in depth.
- **New callback values are not understood after a rollback to the flat-menu code.** → Slash commands remain available; after rollback, users send `/help` to receive a fresh old-format keyboard. No data rollback is required.

## Migration Plan

1. Apply and archive `split-telegram-bot-ai-and-menu` before archiving this change; no application migration is needed.
2. Deploy the backend. New `/help` messages use navigation callbacks, while already-delivered flat keyboards resolve through the legacy mapping.
3. Verify every panel with a technical role and a restricted role, then verify leaf-action parity, legacy callbacks, ticket creation, and Sign out confirmation/cancellation on Telegram.
4. Roll back by reverting the backend change and restarting the menu bot. Existing sessions and data are untouched; users run `/help` for a freshly rendered compatible keyboard.

## Open Questions

None.
