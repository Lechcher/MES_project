# Spec Delta

## MODIFIED Requirements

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

