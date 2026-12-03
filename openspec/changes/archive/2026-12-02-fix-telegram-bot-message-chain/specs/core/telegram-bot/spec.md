# Spec Delta

## MODIFIED Requirements

### Requirement: Authenticate Telegram users before any bot use

The system SHALL refuse every bot command except `/start`, `/help`, `/login`,
and `/link` until the Telegram identity is linked to an active MES user.
Linking SHALL be possible through a single-use, time-limited link code
generated on the website for the signed-in user, or through in-bot credentials
fallback that verifies the same password the web login verifies. A revoked or
expired link SHALL behave exactly like an unlinked identity. The check SHALL
apply to every message the chat sends, not only to commands: an unlinked chat
that sends anything else SHALL be refused with the login instructions rather
than ignored.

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

### Requirement: Answer questions through a read-only tool-calling AI agent

The AI agent SHALL answer user questions only by calling a fixed set of
read-only tools. Tools SHALL execute through the same domain query functions
and the same authorization as the web/GraphQL surface, scoped to the linked
viewer. The agent SHALL NOT execute plain-text SQL or any write operation, and
SHALL report a refusal instead of returning data the viewer may not see.
Invoking the question command SHALL always produce exactly one reply — an
answer, a plain unavailability notice, or a budget refusal — and never
silence.

#### Scenario: Question answered through tools
- **WHEN** an authenticated user asks a question the tools can answer
- **THEN** the answer is grounded in tool results for the data the viewer is allowed to see, with no invented figures

#### Scenario: Out-of-scope data
- **WHEN** the answer would require records the viewer's roles and department forbid
- **THEN** the agent states the limitation instead of returning the data

#### Scenario: Write request through the agent
- **WHEN** a user asks the agent to change data
- **THEN** the agent explains it is read-only and points at the bot's dedicated command (for example `/newticket`) or the web app

#### Scenario: Query budget
- **WHEN** a user exceeds the configured per-user AI query budget
- **THEN** further `/ask` requests are refused until the budget window resets

#### Scenario: A question always gets an answer
- **WHEN** a linked viewer sends a question and the AI endpoint is unconfigured, unreachable, or has no model selected
- **THEN** the bot replies with the plain unavailability notice, and the viewer is never left without any response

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

## ADDED Requirements

### Requirement: Route every bot message through the authentication chain

Every message the bot receives SHALL pass through the middleware chain to a
terminal handler. A handler that does not handle a message SHALL pass it on
instead of ending the chain, so no command, and no plain text, is silently
dropped: each message ends with exactly one of a command result, a refusal
that states the reason, the unknown-command reply, or the help fallback.

#### Scenario: A non-login message reaches the rest of the chain
- **WHEN** a chat sends a text message that the login handler does not handle
- **THEN** the message continues to the authentication guard and the command surface instead of stopping at the login handler

#### Scenario: Every message ends with exactly one reply
- **WHEN** a viewer sends a command the bot serves, a command it does not serve, or plain text
- **THEN** the bot replies exactly once: the command result, the unknown-command reply, or the help fallback — and never nothing

#### Scenario: A chat that is not linked is refused, not ignored
- **WHEN** an unlinked chat sends any message other than the four pre-login commands
- **THEN** the bot replies with the login instructions, and no feature, dashboard, profile, or AI handler runs