# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Credential linking attempts are throttled
The system SHALL bind and throttle `/link` credential attempts and `TELEGRAM_BOT_TOKEN`-based login attempts per Telegram chat and per originating identity, returning a single reusable throttled result and refusing further attempts until the configured window resets.

#### Scenario: Repeated Telegram credential guessing
- **WHEN** an unlinked chat exceeds the configured failure budget for credential linking
- **THEN** further attempts are refused until the retry window expires and no Telegram identity is linked

#### Scenario: Throttling survives restart
- **WHEN** the bot restarts before a chat's retry window expires
- **THEN** the remaining failure count and delay remain enforced
