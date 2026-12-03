# Design

## Context

See `proposal.md` for motivation and the two spec deltas for behavior. The bot composition already has one shared pre-login surface in `backend/src/telegram/bot.ts`: `registerLoginCommands` runs, then the guard, then each bot's own surface. Telegram's Bot API has only `deleteMessage` and `deleteMessages`, both keyed by message ID. It has no "delete whole private-chat history" method, so a tracker must supply the IDs the command deletes.

## Goals / Non-Goals

**Goals:**

- One `/clear` definition mounted into both bots before the guard.
- Private-chat safety, bounded memory, batch deletion with failure isolation.
- Exact, honest user feedback; no session or domain-data change.

**Non-Goals:**

- No MTProto or user-client history access, no persistent message-ID store, no group cleanup, no Bot API manual raw call outside grammY.
- No deletion guarantees for messages older than Telegram allows or from before the process tracked them.

## Decisions

### 1. Share one command registration in the common pre-login chain

`configurePreLogin` mounts `registerClearCommand` after login commands and before `authMiddleware`, so both bots reach `/clear` without duplicating the handler. The shared login surface already exists there, and the guard concept ("only these commands are pre-login") now contains `/clear`.

- **Alternative — separate registrations in `configureMenuBot` and `configureAiBot`:** rejected; the command's semantics are identical and the pre-login list must stay one definition.
- **Alternative — mount behind the guard:** rejected; an unlinked chat could not clear login prompts, which is exactly when clutter matters.

### 2. Track message IDs in memory; never persist them

`chat-history.ts` keeps a per-chat, bounded FIFO of tracked private-chat IDs. Incoming private `message` updates record the incoming message ID. Outgoing bot API results record the returned `message_id` for the small set of send methods used by this module. The tracker stores only Telegram IDs for private chats, never message text or MES data. `resetChatHistory()` gives tests a clean seam, and the bound prevents a busy chat from growing memory without limit.

- **Alternative — a `telegram_chat_messages` table:** rejected; Telegram forbids deleting most messages after 48 hours, so persistent IDs would mostly be dead weight and would retain unnecessary operational data.
- **Alternative — track only bot outgoing messages:** rejected; in a private chat, Telegram permits a bot to delete incoming messages too, and leaving the user's commands behind would not clean the visible chat.
- **Alternative — use MTProto or the Telegram web client:** rejected; those are separate channel concerns and would add permissions far beyond the inbound bot.

### 3. Delete in bounded batches with safe degradation

The command drains the chat's tracked IDs, chunks them to at most 100 IDs, and calls grammY's typed `api.deleteMessages`. On batch failure it falls back to per-message `deleteMessage`, ignoring a failure for an individual ID, so one old or already-deleted message cannot abort cleanup. If nothing could be deleted, the command says so plainly. The confirmation is sent only after the deletion attempt, so it is not itself deleted.

- **Alternative — only call `deleteMessage` one by one:** rejected; 100 message IDs per batch is the supported, efficient API contract.
- **Alternative — treat any partial failure as a hard error:** rejected; old messages are expected to be undeletable, and the user still needs the chat to stay usable.

### 4. Private-only acceptance and cleanup-only scope

The handler checks the current chat type before draining anything. A non-private chat receives one explanatory reply and no deletion call. A successful `/clear` never calls `signOut`, `revokeLink`, `answerAgentQuestion`, `listTasks`, `createTask`, or any domain function; it is intentionally separate from authentication and feature behavior.

## Risks / Trade-offs

- **Messages older than Telegram's deletion window cannot be removed.** → Confirmation text says "permitted recent messages" and notes that other messages may remain.
- **A process restart starts a new ID memory.** → The command becomes more effective for messages sent after that process started; the design does not promise historical deletion.
- **A tracked message may already be deleted by the user.** → Batch deletion skips missing IDs, and the individual fallback keeps one bad ID from stopping the rest.
- **Tracking every private message adds a middleware hop.** → The middleware is small, bounded, and shared; no new dependency or persistent store is introduced.
- **`/clear` is reachable while unlinked.** → It is deliberately cleanup-only: no linked MES session is created or destroyed, and no protected data is read or written.

## Migration Plan

1. Deploy the backend; `/clear` is additive and both bots need no schema or settings change.
2. Users invoking `/clear` remove the messages sent while that process is running, and future messages become removable too.
3. Rollback by reverting the backend change. Existing sessions and data are untouched; the command disappears and slash commands continue.

## Open Questions

None.