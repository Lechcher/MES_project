# core/telegram-bot Specification

## Purpose
TBD - created by archiving change add-telegram-bot. Update Purpose after archive.

## Requirements

### Requirement: Authenticate Telegram users before any bot use

The system SHALL refuse every bot command except `/start`, `/help`, `/login`,
`/link`, and `/clear` until the Telegram identity is linked to an active MES
user, on each of the two bots (the AI chat bot and the menu bot). Linking SHALL
be possible through a single-use, time-limited link code generated on the
website for the signed-in user, or through in-bot credentials fallback that
verifies the same password the web login verifies. The link SHALL be shared:
one link authorizes that Telegram identity on both bots, and a revoked or
expired link SHALL behave exactly like an unlinked identity on both. The check
SHALL apply to every message the chat sends, not only to commands: an unlinked
chat that sends anything else SHALL be refused with the login instructions
rather than ignored. `/clear` belongs to that pre-login surface: it is
private-chat cleanup only and never signs a user out.

#### Scenario: Unauthenticated user opens the bot
- **WHEN** a Telegram user that has no active link sends any command other than `/start`, `/help`, `/login`, `/link`, or `/clear`
- **THEN** the bot replies with the login instructions and executes nothing

#### Scenario: Unauthenticated chat sends any other message
- **WHEN** a Telegram user that has no active link sends plain text, an unknown command, or a command reserved for linked viewers
- **THEN** the bot replies with the login instructions and executes nothing, instead of staying silent

#### Scenario: Link code login (preferred flow)
- **WHEN** a signed-in user generates a link code on the website and sends it to the bot with `/link`
- **THEN** the bot marks the Telegram identity as linked to that user and confirms the login
- **AND** the code is rejected on any second use

#### Scenario: Link code expiry
- **WHEN** a link code is older than its expiry or has been consumed
- **THEN** the bot rejects it and asks the user to generate a new code

#### Scenario: Credentials fallback login
- **WHEN** an unlinked user sends valid MES credentials with `/login`
- **THEN** the bot links the Telegram identity to that account and deletes the credential message where Telegram allows
- **AND** invalid credentials produce the same generic failure as a wrong password, without revealing which accounts exist

#### Scenario: Revoked link loses access
- **WHEN** a linked account is revoked from the website (or the MES account is deactivated)
- **THEN** subsequent bot commands behave like an unlinked identity

#### Scenario: One link serves both bots
- **WHEN** a Telegram identity links its account through either bot
- **THEN** that identity is signed in on the other bot too, without linking again

#### Scenario: Both bots refuse an unlinked identity
- **WHEN** an unlinked chat sends a question, a menu command, or plain text to either bot
- **THEN** that bot replies with the login instructions and executes nothing

#### Scenario: Cleanup is reachable before sign-in
- **WHEN** an unlinked private chat sends `/clear` to either bot
- **THEN** the bot runs the private-chat cleanup surface instead of requiring login

### Requirement: Configure the bot from environment and website
Every bot setting (each bot's enable flag and token, the AI endpoint, default
model, push alerts) SHALL be resolvable from the backend environment and from
the website, with a documented precedence: per-user preference → website
setting → environment variable → built-in default. The menu bot's token SHALL
keep the existing `TELEGRAM_BOT_TOKEN`, and the AI chat bot SHALL have its own
token (`TELEGRAM_AI_BOT_TOKEN`) and enable flag. Secrets SHALL never appear in
bot messages, logs, or GraphQL responses unmasked. The GraphQL settings type
SHALL declare every field the client contract relies on, including presence
flags for each token, so the settings editor can show "not configured" without
the server revealing any part of a secret. Every bot setting (each bot's enable flag and token, the AI endpoint, default model, push alerts) SHALL be resolvable from the backend environment and from the website, with a documented precedence: per-user preference → website setting → environment variable → built-in default. The menu bot's token SHALL keep the existing `TELEGRAM_BOT_TOKEN`, and the AI chat bot SHALL have its own token (`TELEGRAM_AI_BOT_TOKEN`) and enable flag. Secrets SHALL never appear in bot messages, logs, or GraphQL responses unmasked. The GraphQL settings type SHALL declare every field the client contract relies on, including presence flags for each token, so the settings editor can show "not configured" without the server revealing any part of a secret. Stored bot secrets SHALL be encrypted at rest, and legacy plaintext secrets SHALL be migrated once to ciphertext before being read by application code.

#### Scenario: Environment bootstrap
- **WHEN** a deployment provides bot settings only through environment variables
- **THEN** the bot starts with those values without any website configuration

#### Scenario: Website overrides environment
- **WHEN** an operator saves a different value in the website's Telegram settings
- **THEN** the website value takes precedence for new sessions, and the environment value is used again when the website value is cleared

#### Scenario: Secret masking
- **WHEN** bot settings (including the AI API key and bot token) are read through any surfacing other than the settings editor
- **THEN** only the masked form is shown, and no secret is written to logs or audit records

#### Scenario: Presence flags beside the masked secrets
- **WHEN** a client reads the bot settings through the settings query or saves them through the settings mutation
- **THEN** the type carries `botTokenSet` and `aiApiKeySet` as non-null booleans beside the masked values, so the settings editor can show "not configured" without the server revealing any part of the secret

#### Scenario: Per-user model preference overrides the global default
- **WHEN** a user selects a model inside the bot
- **THEN** that model is used for their subsequent questions, without changing the default for other users

#### Scenario: The two bots resolve independently
- **WHEN** only one of the two bots is enabled and has a resolvable token
- **THEN** only that bot polls, and the other stays inert without affecting it or the API service

#### Scenario: The AI bot token has its own presence flag
- **WHEN** a client reads the bot settings
- **THEN** the type carries a presence flag for the AI bot token beside its masked value, exactly as for the menu bot token

#### Scenario: Legacy plaintext bot settings are migrated
- **WHEN** stored settings contain a plaintext bot token or AI API key and encryption is configured
- **THEN** the first read migrates that setting to ciphertext, no plaintext value is logged, and subsequent reads return the masked value only

#### Scenario: Encryption missing for sensitive settings
- **WHEN** production starts with stored sensitive settings but no configured encryption key
- **THEN** startup fails with a configuration error naming the missing key and no secret is read or migrated

### Requirement: Maintain the AI model catalog from an OpenAI-compatible endpoint
The system SHALL fetch the available model list from the configured OpenAI-compatible base URL, cache it, and make switching models possible from inside the bot. A failed fetch SHALL keep the last known catalog rather than leaving the user without options.

#### Scenario: Catalog refresh
- **WHEN** the bot starts or an operator requests a refresh
- **THEN** the models reported by the endpoint's catalog route are stored with their identifiers and shown to users on request

#### Scenario: Catalog unavailable
- **WHEN** the endpoint's catalog route fails or is unreachable
- **THEN** the bot keeps serving the last cached catalog and reports that the list may be stale

#### Scenario: User switches model
- **WHEN** a user runs the model command with an identifier from the catalog
- **THEN** subsequent answers for that user use the selected model and the change survives bot restarts

### Requirement: Answer questions through a read-only tool-calling AI agent
The AI agent SHALL answer user questions only by calling a fixed set of read-only tools. Tools SHALL execute through the same domain query functions and the same authorization as the web/GraphQL surface, scoped to the linked viewer. The agent SHALL NOT execute plain-text SQL or any write operation, and SHALL report a refusal instead of returning data the viewer may not see. This boundary SHALL hold in code, not only in the prompt: the agent is constructed with no free-text database query tool and no create, update, or delete tool. On the AI chat bot, answering questions SHALL be the whole surface. Invoking the question command SHALL always produce exactly one reply — an answer, a plain unavailability notice, or a budget refusal — and never silence.

#### Scenario: Question answered through tools
- **WHEN** an authenticated user asks a question the tools can answer
- **THEN** the answer is grounded in tool results for the data the viewer is allowed to see, with no invented figures

#### Scenario: Out-of-scope data
- **WHEN** the answer would require records the viewer's roles and department forbid
- **THEN** the agent states the limitation instead of returning the data

#### Scenario: Write request through the agent
- **WHEN** a user asks the agent to change data
- **THEN** the agent explains it is read-only and points at the menu bot's dedicated command or the web app

#### Scenario: Query budget
- **WHEN** a user exceeds the configured per-user AI query budget
- **THEN** further `/ask` requests are refused until the budget window resets

#### Scenario: A question always gets an answer
- **WHEN** a linked viewer sends a question and the AI endpoint is unconfigured, unreachable, or has no model selected
- **THEN** the bot replies with the plain unavailability notice, and the viewer is never left without any response

#### Scenario: No write or free-text query tool exists
- **WHEN** the agent's tool set is built for a viewer
- **THEN** it contains only the fixed read-only lookup tools, and no tool accepts a SQL string or mutates data

#### Scenario: The AI bot offers no feature commands
- **WHEN** a linked viewer sends a menu feature command to the AI chat bot
- **THEN** the bot replies that it only answers questions and points at the menu bot

### Requirement: Show the viewer's newest notifications
An authenticated user SHALL be able to list their recent notifications —
including new job openings and job-status changes — from the bot, newest
first, with pagination. Notification records SHALL be the same records the web
surface sees; the bot reads, it does not invent a parallel history.

#### Scenario: List recent notifications
- **WHEN** an authenticated user requests notifications
- **THEN** the bot lists their most recent notification records (template, channel, status, timestamp) and offers the next page when more exist

#### Scenario: No notifications
- **WHEN** the viewer has no notification records
- **THEN** the bot says so plainly instead of showing an empty error

### Requirement: Create job tickets from the bot for authorized roles
The bot SHALL offer a guided job-ticket creation flow to users holding one of
the roles permitted to create tickets on the web surface (Department Head, HR
Manager, Super Admin, Tech Lead). Creation SHALL go through the existing task
creation domain function, produce the same initial ticket state and audit
record as the web flow, and be refused for every other role.

#### Scenario: Authorized user creates a ticket
- **WHEN** a user with a permitted role completes the guided creation flow
- **THEN** a ticket is created through the existing domain path with its identifier reported back, and an audit entry records the action as coming from the bot

#### Scenario: Unauthorized user attempts creation
- **WHEN** a user without a permitted role starts the creation flow
- **THEN** the bot refuses before asking for any details

#### Scenario: Abandoned flow
- **WHEN** a user cancels or stops answering mid-flow
- **THEN** no ticket is created and no partial record remains

### Requirement: Look up jobs, planning, and performance information
The bot SHALL provide read-only lookup of Jobs & Projects, Planning &
Attendance, and Performance & Audit information, scoped by exactly the same
authorization rules and department visibility as the GraphQL surface.

#### Scenario: Lookup within permissions
- **WHEN** an authenticated user requests information in a module their roles permit
- **THEN** the bot returns the same records, fields, and scope the viewer would see on the web surface

#### Scenario: Lookup outside permissions
- **WHEN** the requested module or record is outside the viewer's permissions
- **THEN** the bot refuses with the access-denied reason and returns nothing

### Requirement: Show audit log and server status
The bot SHALL show recent audit-log entries to users authorized for them on the
web surface, and a server status summary to technical roles containing service
health and recent recorded failures. Status data SHALL never include secrets,
tokens, or credential material.

#### Scenario: Audit entries
- **WHEN** an authorized user requests recent audit entries
- **THEN** the bot lists them newest-first with the same fields the audit log exposes, paginated

#### Scenario: Audit without permission
- **WHEN** a user not authorized for audit data requests it
- **THEN** the bot refuses before reading any rows

#### Scenario: Status summary
- **WHEN** a user with a technical role requests status
- **THEN** the bot reports service health and recent failures (for example recent failed notification deliveries and recent error events) without exposing credentials

### Requirement: Deliver notification alerts to linked Telegram accounts
The notification engine SHALL support Telegram as an additional delivery channel: when an authenticated user has an active link and push alerts are enabled for them, a newly recorded notification SHALL be delivered to that specific user's Telegram chat through the menu bot's best-effort, failure-isolated path. Delivery failure SHALL never roll back or fail the domain change that triggered it. Notifications SHALL NOT be broadcast to every linked chat or subscriber list.

#### Scenario: Push delivered
- **WHEN** a workflow event records a notification for a user who has an active link with push alerts enabled
- **THEN** the message is sent to that user's Telegram chat through the menu bot and the record's delivery outcome is updated as usual

#### Scenario: Push disabled or unlinked
- **WHEN** the user has no active link, or push alerts are disabled
- **THEN** no Telegram message is attempted and the existing delivery path is unaffected

#### Scenario: Push failure isolation
- **WHEN** Telegram delivery fails (blocked bot, unreachable API)
- **THEN** the notification record is marked failed with the reason and the triggering domain change stays committed

### Requirement: Keep the bot alive across restart conflicts

Each bot SHALL keep polling when Telegram's single-instance rule rejects a
start: a conflicting start SHALL be retried with a bounded backoff, and the
bot SHALL only report failure when retries cannot make progress. A dead bot
that answers nothing SHALL NOT be a silently accepted outcome. The two bots
SHALL be supervised independently, so one bot's failure never stops the other.

#### Scenario: Conflicting start is retried
- **WHEN** the bot's first long-polling request is rejected because another instance still holds the update window
- **THEN** the bot retries with a short backoff instead of giving up, and begins answering commands once the window frees

#### Scenario: Persistent failure is reported
- **WHEN** every retry of a conflicting start is rejected
- **THEN** the bot logs the failure and stops without disrupting the rest of the service, and the reason remains discoverable in the server logs

#### Scenario: One bot's failure leaves the other polling
- **WHEN** one of the two bots exhausts its retries and stops
- **THEN** the other bot keeps answering and the API service keeps running

### Requirement: Present a dashboard of the viewer's own context

The bot SHALL show a dashboard after a successful login and whenever the
viewer asks for it. The dashboard SHALL contain the viewer's identity summary,
the commands the viewer's roles unlock, and personal counts (their open
tickets and their newest notifications). Every element SHALL be scoped exactly
to the linked viewer. The dashboard command SHALL be mounted on the bot, so a
linked viewer can reach it.

#### Scenario: Dashboard after login
- **WHEN** a viewer links with a code or signs in with credentials
- **THEN** the bot shows the dashboard — identity summary, available commands, personal counts — instead of a bare confirmation line

#### Scenario: Dashboard on demand
- **WHEN** a linked viewer asks for the dashboard
- **THEN** the bot re-renders the same summary without requiring another authentication

#### Scenario: The command menu follows the viewer's roles
- **WHEN** a viewer whose roles cannot create tickets opens the dashboard
- **THEN** the dashboard offers only the commands those roles unlock

#### Scenario: The counts are the viewer's own
- **WHEN** the dashboard renders counts
- **THEN** every count reflects only what the viewer is authorized to see, never another user's data

### Requirement: Report the linked account on request

The bot SHALL let a linked viewer see which MES account the chat is signed in
as. The summary SHALL report the viewer's name, user code, email, department,
roles, and link information. It SHALL contain no secrets and no other user's
data. The account command SHALL be mounted on the bot, so a linked viewer can
reach it.

#### Scenario: Profile summary
- **WHEN** a linked viewer asks for their account information
- **THEN** the bot reports the linked account's name, user code, email, department, and roles

#### Scenario: Profile is viewer-scoped
- **WHEN** any viewer requests their account information
- **THEN** the response contains only that viewer's own information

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

### Requirement: Welcome the user when /ask is invoked without a question

On the AI chat bot, invoking the assistant command with no question SHALL
reply with a welcome message: what the assistant can answer, that it is
read-only, and an example question. It SHALL NOT answer a question that was
not asked, and it SHALL NOT spend the viewer's AI budget.

#### Scenario: Bare /ask welcomes
- **WHEN** a linked viewer invokes /ask with no question on the AI chat bot
- **THEN** the bot replies with the welcome message (scope, read-only nature, an example question) and runs no agent call

### Requirement: Show the signed-in commands on /help

A linked viewer's /help SHALL list the signed-in surface — the commands their
roles unlock, including the shared `/clear` cleanup command — instead of the
login instructions, on the menu bot as the main inline-keyboard menu. Every
main-menu entry SHALL lead to its command-specific submenu. An unlinked chat's
/help SHALL keep showing the login instructions.

#### Scenario: Help after login
- **WHEN** a linked viewer sends /help on the menu bot
- **THEN** the bot lists the signed-in commands available to that viewer, with the matching main-menu buttons

#### Scenario: Help lists the cleanup command
- **WHEN** a linked viewer opens the signed-in help on either bot
- **THEN** the help text lists `/clear` as the private-chat cleanup command

#### Scenario: Help before login
- **WHEN** an unlinked chat sends /help
- **THEN** the bot replies with the login instructions

#### Scenario: Slash commands remain discoverable
- **WHEN** a linked viewer opens the signed-in help or a command submenu
- **THEN** the bot keeps the relevant slash command and any supported arguments visible beside the button-based flow

### Requirement: Route every bot message through the authentication chain
Every message the bot receives SHALL pass through the middleware chain to a terminal handler. A handler that does not handle a message SHALL pass it on instead of ending the chain, so no command, and no plain text, is silently dropped: each message ends with exactly one of a command result, a refusal that states the reason, the unknown-command reply, or the help fallback. Only `/start`, `/help`, `/language`, `/login`, `/link`, and `/clear` are available before linking; all other messages SHALL require an active link and SHALL be refused in the chat's resolved language.

#### Scenario: A non-login message reaches the rest of the chain
- **WHEN** a chat sends a text message that the login handler does not handle
- **THEN** the message continues to the authentication guard and the command surface instead of stopping at the login handler

#### Scenario: Every message ends with exactly one reply
- **WHEN** a viewer sends a command the bot serves, a command it does not serve, or plain text
- **THEN** the bot replies exactly once: the command result, the unknown-command reply, or the help fallback — and never nothing

#### Scenario: A chat that is not linked is refused, not ignored
- **WHEN** an unlinked chat sends any message other than the four pre-login commands plus `/language`
- **THEN** the bot replies with the login instructions, and no feature, dashboard, profile, or AI handler runs

### Requirement: Present the menu bot's features as an inline keyboard

The menu bot SHALL render its menu with inline keyboard buttons: each button
is a feature the linked viewer's roles unlock, and buttons a role cannot use
SHALL NOT be shown. A button tap SHALL be answered exactly once, producing the
same result as the corresponding slash command, and SHALL acknowledge the
callback so the client does not hang.

#### Scenario: Buttons follow the viewer's roles
- **WHEN** a linked viewer opens the menu
- **THEN** only the features their roles unlock appear as buttons

#### Scenario: A button tap runs the feature
- **WHEN** a linked viewer taps a feature button
- **THEN** the bot produces the same reply as the matching slash command and acknowledges the callback exactly once

#### Scenario: An unlinked chat tapping a button is refused
- **WHEN** a chat with no active link taps any menu button
- **THEN** the bot replies with the login instructions and executes nothing

### Requirement: Treat free text on the AI chat bot as a question

On the AI chat bot, a text message that is not a command SHALL be treated as a
question for the read-only agent. The bot SHALL answer exactly once — the
agent's answer, an unavailability notice, or a budget refusal — and SHALL NOT
spend budget on an empty message.

#### Scenario: Free-text question is answered
- **WHEN** a linked viewer sends a plain-text question to the AI chat bot
- **THEN** the bot runs the agent as that viewer and replies with the answer

#### Scenario: Free-text question when AI is unavailable
- **WHEN** the endpoint is unconfigured or unreachable
- **THEN** the bot replies with the plain unavailability notice instead of silence

#### Scenario: Empty message costs no budget
- **WHEN** a linked viewer sends an empty or whitespace-only message
- **THEN** the bot replies with the usage hint and runs no agent call

### Requirement: Point AI commands on the menu bot at the AI chat bot

The menu bot SHALL NOT serve the AI surface. When a linked viewer sends an AI
command there, the menu bot SHALL direct them to the AI chat bot instead of
answering the question itself.

#### Scenario: /ask on the menu bot redirects
- **WHEN** a linked viewer sends /ask with a question to the menu bot
- **THEN** the bot replies that questions are answered by the AI chat bot and runs no agent call

#### Scenario: /model on the menu bot redirects
- **WHEN** a linked viewer sends /model to the menu bot
- **THEN** the bot replies that model selection lives on the AI chat bot

### Requirement: Scope the feature surface to the menu bot

The dashboard, profile, lookups, notifications, ticket creation, audit log and
server status SHALL be served by the menu bot, under the same per-command
authorization as before. Splitting the bots SHALL NOT change what any of those
commands returns for a given viewer.

#### Scenario: Feature behavior is unchanged by the split
- **WHEN** a linked viewer runs a feature command on the menu bot
- **THEN** the reply is the same data, scope and wording as before the split

#### Scenario: Unconfigured AI bot does not disable the menu bot
- **WHEN** the AI chat bot is disabled or has no token
- **THEN** every menu bot feature, including the keyboard menu, still works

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

### Requirement: Let an unlinked chat pick its language

The pre-login surface shared by both bots SHALL include the `/language`
command, so a chat with no active link can still choose the language it reads
before signing in. The language command SHALL NOT link the chat, revoke a link,
or grant any access by itself — it only decides which language the bot speaks.

#### Scenario: `/language` before login
- **WHEN** an unlinked private chat sends `/language` to either bot
- **THEN** the bot offers the language choices instead of refusing the command as unknown or out of surface

#### Scenario: The language command grants no access
- **WHEN** an unlinked chat that has set its language then sends a command outside the pre-login surface
- **THEN** the chat is still refused with the login instructions, in the language it chose

### Requirement: Answer every surface in the chat's language

Every reply the bots send — the login instructions, the signed-in menus and
inline keyboards, command results and confirmations, refusals, fallbacks, and
notification push wrappers — SHALL be rendered in the language resolved for the
chat's Telegram identity, using the catalogs and resolution defined by the
`telegram-bot-language` capability.

#### Scenario: The login prompt follows the chat's language
- **WHEN** an unlinked chat whose resolved language is Vietnamese triggers the authentication guard
- **THEN** the bot replies with the login instructions in Vietnamese and executes nothing

#### Scenario: Menus and results follow the chat's language
- **WHEN** a linked viewer whose resolved language is Vietnamese opens the menu keyboard or runs any signed-in command
- **THEN** the keyboard labels and the command reply are in Vietnamese

#### Scenario: Push wrappers follow the chat's language
- **WHEN** an authenticated user with an active link whose language preference is Vietnamese receives a Telegram notification push
- **THEN** the wrapper text the bot generates around the notification content is in Vietnamese

### Requirement: Reach cleanup and language from the signed-in menu keyboard

The menu bot's signed-in keyboard SHALL carry a direct button for the `/clear`
cleanup and a direct button for the `/language` picker, each running the same
body as its slash command, and every keyboard the bot renders SHALL lay its
entries out at most two per row.

#### Scenario: The menu carries the cleanup and language buttons
- **WHEN** a linked viewer opens the signed-in menu keyboard on the menu bot
- **THEN** the keyboard carries a Clear chat button that runs the private-chat cleanup and a Language button that opens the language picker, neither of which signs the viewer out

#### Scenario: The keyboard stays compact
- **WHEN** the signed-in menu keyboard or any submenu is rendered for any role
- **THEN** no row carries more than two buttons

### Requirement: List records as cards on the four list surfaces

The bot's four list replies — `/tickets` (with or without a search),
`/projects`, `/notifications`, and `/audit` — SHALL present their records as
cards in the chat's resolved language, following the `telegram-bot-record-layout`
capability, instead of monospace tables. Authorization, empty-list replies,
search behavior, and the newest-first ordering SHALL be unchanged.

#### Scenario: Tickets and projects render cards
- **WHEN** an authorized viewer lists tickets or projects
- **THEN** the reply is the same records with the same fields, rendered as cards in the chat's language

#### Scenario: Notifications and audit render cards
- **WHEN** an authorized manager lists notifications, or an authorized technical role lists audit entries
- **THEN** the reply is the same records with the same fields, rendered as cards in the chat's language

#### Scenario: Empty lists are unaffected
- **WHEN** a list has no records to show
- **THEN** the plain "no records" reply is sent exactly as before, with no card and no header

#### Scenario: Search still filters before rendering
- **WHEN** a viewer searches tickets or projects by text
- **THEN** the same filtered records that the table would have shown are rendered as cards

### Requirement: Credential linking attempts are throttled
The system SHALL bind and throttle `/link` credential attempts and `TELEGRAM_BOT_TOKEN`-based login attempts per Telegram chat and per originating identity, returning a single reusable throttled result and refusing further attempts until the configured window resets.

#### Scenario: Repeated Telegram credential guessing
- **WHEN** an unlinked chat exceeds the configured failure budget for credential linking
- **THEN** further attempts are refused until the retry window expires and no Telegram identity is linked

#### Scenario: Throttling survives restart
- **WHEN** the bot restarts before a chat's retry window expires
- **THEN** the remaining failure count and delay remain enforced
