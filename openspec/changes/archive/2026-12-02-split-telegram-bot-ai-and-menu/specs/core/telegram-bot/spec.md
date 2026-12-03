# Spec Delta

## MODIFIED Requirements

### Requirement: Authenticate Telegram users before any bot use

The system SHALL refuse every bot command except `/start`, `/help`, `/login`,
and `/link` until the Telegram identity is linked to an active MES user, on
each of the two bots (the AI chat bot and the menu bot). Linking SHALL be
possible through a single-use, time-limited link code generated on the website
for the signed-in user, or through in-bot credentials fallback that verifies
the same password the web login verifies. The link SHALL be shared: one link
authorizes that Telegram identity on both bots, and a revoked or expired link
SHALL behave exactly like an unlinked identity on both. The check SHALL apply
to every message the chat sends, not only to commands: an unlinked chat that
sends anything else SHALL be refused with the login instructions rather than
ignored.

#### Scenario: Unauthenticated user opens the bot
- **WHEN** a Telegram user that has no active link sends any command other than `/start`, `/help`, `/login`, or `/link`
- **THEN** the bot replies with the login instructions and executes nothing

#### Scenario: Unauthenticated chat sends any other message
- **WHEN** a Telegram user that has no active link sends plain text, an unknown command, or a command reserved for linked viewers
- **THEN** the bot replies with the login instructions and executes nothing, instead of staying silent

#### Scenario: Link code login (preferred flow)
- **WHEN** a signed-in user generates a link code on the website and sends it to the bot with `/link`
- **THEN** the bot marks the Telegram identity as linked to that user and confirms the login
- **AND** the code is rejected on any second use

#### Scenario: Link code expiry
- **WHEN** a link code is older than its expiry or has already been consumed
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
the server revealing any part of a secret.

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

### Requirement: Answer questions through a read-only tool-calling AI agent

The AI agent SHALL answer user questions only by calling a fixed set of
read-only tools. Tools SHALL execute through the same domain query functions
and the same authorization as the web/GraphQL surface, scoped to the linked
viewer. The agent SHALL NOT execute plain-text SQL or any write operation, and
SHALL report a refusal instead of returning data the viewer may not see. This
boundary SHALL hold in code, not only in the prompt: the agent is constructed
with no free-text database query tool and no create, update, or delete tool.
On the AI chat bot, answering questions SHALL be the whole surface. Invoking
the question command SHALL always produce exactly one reply — an answer, a
plain unavailability notice, or a budget refusal — and never silence.

#### Scenario: Question answered through tools
- **WHEN** an authenticated user asks a question the tools can answer
- **THEN** the answer is grounded in tool results for the data the viewer is allowed to see, with no invented figures

#### Scenario: Out-of-scope data
- **WHEN** the answer would require records the viewer's roles and department forbid
- **THEN** the agent states the limitation instead of returning the data

#### Scenario: Write request through the agent
- **WHEN** a user asks the agent to change data
- **THEN** the agent explains it is read-only and points at the menu bot's dedicated command (for example `/newticket`) or the web app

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
- **WHEN** a linked viewer sends a menu feature command (for example `/tickets` or `/newticket`) to the AI chat bot
- **THEN** the bot replies that it only answers questions and points at the menu bot

### Requirement: Deliver notification alerts to linked Telegram accounts

The notification engine SHALL support Telegram as an additional delivery
channel: when an authenticated user has an active link and push alerts are
enabled for them, a newly recorded notification SHALL be delivered to their
Telegram chat through the same best-effort, failure-isolated path as the
existing webhook delivery. Delivery SHALL go out through the menu bot, and
delivery failure SHALL never roll back or fail the domain change that
triggered it.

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

### Requirement: Confirm the sign-out when ending the session

Ending the bot session SHALL revoke the link and reply with a confirmation
that states the outcome: which account was signed out, that the chat can no
longer reach the system, and how to sign back in. Because the link is shared,
signing out on one bot SHALL end the session on both.

#### Scenario: Logout confirms the outcome
- **WHEN** a linked viewer ends the bot session
- **THEN** the bot revokes the link and confirms the sign-out, naming the account that was signed out and how to sign back in

#### Scenario: Logout when not signed in
- **WHEN** a chat with no active link ends the bot session
- **THEN** the bot states that the chat is not signed in and changes nothing

#### Scenario: Sign-out applies to both bots
- **WHEN** a linked viewer signs out on either bot
- **THEN** the other bot treats that Telegram identity as unlinked on its next message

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
roles unlock — instead of the login instructions, on the menu bot as an inline
keyboard menu. An unlinked chat's /help SHALL keep showing the login
instructions.

#### Scenario: Help after login
- **WHEN** a linked viewer sends /help on the menu bot
- **THEN** the bot lists the signed-in commands available to that viewer, with the matching inline keyboard buttons

#### Scenario: Help before login
- **WHEN** an unlinked chat sends /help
- **THEN** the bot replies with the login instructions

## ADDED Requirements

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