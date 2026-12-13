/**
 * The English message catalog — the base language.
 *
 * This catalog is the single source of every user-facing string the two bots
 * generate. Its keys form the `MessageId` union the Vietnamese catalog is
 * checked against, so a new string that exists here but not there is a
 * typecheck failure, not a Vietnamese user seeing English by surprise.
 *
 * Interpolation uses `{name}` placeholders; values are HTML-escaped by the
 * formatter, so callers pass raw record values (a title with `<` must not
 * break the message).
 */

export const en = {
	/* Pre-login surface (renderLoginPrompt) */
	"loginPrompt.title": "🔐 <b>Sign in to use this bot</b>",
	"loginPrompt.step1":
		"1. Open the MES website → <b>Settings → Telegram</b> and generate a link code.",
	"loginPrompt.step2": "2. Send it here: <code>/link LINK-XXXX</code>",
	"loginPrompt.clearHint":
		"Send <code>/clear</code> to remove recent messages this bot is allowed to delete (private chats only).",
	"loginPrompt.fallback":
		"Fallback (the code is preferred — never leave a password in chat):",
	"loginPrompt.fallbackCommand":
		"<code>/login email@mes.local your-password</code>",

	/* /link and /login */
	"link.usage":
		"Usage: <code>/link LINK-XXXX</code> — generate the code in Settings → Telegram on the website.",
	"link.invalid":
		"❌ That link code is invalid, expired, or already used. Generate a new one in Settings → Telegram.",
	"link.inactive":
		"✅ Linked, but this account is no longer active. Contact an administrator.",
	"login.alreadySignedIn":
		"You are already signed in. Use /logout to switch accounts.",
	"login.usage":
		"Usage: <code>/login email@mes.local your-password</code> (the link code is preferred).",
	"login.invalidCredentials":
		"❌ Sign-in failed. Check your email/user code and password, and try again.",
	"logout.notSignedIn": "You are not signed in on this bot.",
	"logout.confirm":
		"👋 Signed out {name} ({code}). This chat can no longer reach the system — reconnect any time with /link.",

	/* Signed-in help */
	"help.menuTitle": "<b>MES menu bot</b> — you are signed in.",
	"help.askAi":
		"Questions about the system? Ask the AI chat bot (read-only).",
	"cmd.notifications": "/notifications — your newest notifications",
	"cmd.lookup": "/lookup — jobs, planning, performance information",
	"cmd.audit": "/audit — recent audit entries",
	"cmd.status": "/status — server health",
	"cmd.dashboard": "/dashboard — who you are and what is waiting on you",
	"cmd.profile": "/profile — the account this chat is linked to",
	"cmd.newticket": "/newticket — create a job ticket",
	"cmd.clear": "/clear — remove recent messages from this private chat",
	"cmd.logout": "/logout — end this bot session",

	/* Dashboard and profile */
	"dashboard.department": "Department: {value}",
	"dashboard.openTickets": "open tickets assigned to you: {count}",
	"dashboard.notifications": "notifications: {count}",
	"profile.title": "<b>Your MES account</b>",
	"profile.name": "name: {value}",
	"profile.userCode": "user code: {value}",
	"profile.email": "email: {value}",
	"profile.department": "department: {value}",
	"profile.roles": "roles: {value}",
	"profile.linkedSince": "linked since: {value}",
	"profile.lastSeen": "last seen: {value}",
	"profile.telegram": "telegram: @{value}",

	/* Table, clipping, pagination */
	"clip.marker": "… (truncated)",
	"page.footer": "\n<i>Page {page} of {total}</i>",

	/* Menu keyboard: leaf actions */
	"action.dashboard": "📊 Open dashboard",
	"action.profile": "👤 View profile",
	"action.tickets": "🎫 List tickets",
	"action.projects": "📁 List projects",
	"action.notifications": "🔔 Latest notifications",
	"action.audit": "🧾 Recent audit entries",
	"action.status": "🩺 Current server status",
	"action.newticket": "➕ Start new ticket",
	"action.logout": "🚪 Confirm sign out",
	"action.clear": "🧹 Clear chat",
	"action.language": "🌐 Language",

	/* Menu keyboard: command panels */
	"panel.dashboard.label": "📊 Dashboard",
	"panel.dashboard.title": "📊 Dashboard",
	"panel.dashboard.description":
		"View your identity and what is waiting on you.",
	"panel.profile.label": "👤 Profile",
	"panel.profile.title": "👤 Profile",
	"panel.profile.description":
		"See which MES account this Telegram chat is linked to.",
	"panel.tickets.label": "🎫 Tickets",
	"panel.tickets.title": "🎫 Tickets",
	"panel.tickets.description":
		"List visible tickets, search by text, or start a new ticket when permitted.",
	"panel.projects.label": "📁 Projects",
	"panel.projects.title": "📁 Projects",
	"panel.projects.description":
		"List visible projects or search by code and name.",
	"panel.notifications.label": "🔔 Notifications",
	"panel.notifications.title": "🔔 Notifications",
	"panel.notifications.description":
		"Read the newest notification records visible to your roles.",
	"panel.audit.label": "🧾 Audit log",
	"panel.audit.title": "🧾 Audit log",
	"panel.audit.description":
		"Read the newest audit entries visible to your roles.",
	"panel.status.label": "🩺 Server status",
	"panel.status.title": "🩺 Server status",
	"panel.status.description":
		"Check service health and recent delivery failures without secrets.",
	"panel.newticket.label": "➕ New ticket",
	"panel.newticket.title": "➕ New ticket",
	"panel.newticket.description":
		"Start guided ticket creation. Send /cancel at any time to stop.",
	"panel.help.label": "❓ Help",
	"panel.help.title": "❓ Help &amp; commands",
	"panel.help.description":
		"Review the signed-in commands and where to ask the read-only AI chat bot.",
	"panel.logout.label": "🚪 Sign out",
	"panel.logout.title": "🚪 Sign out",
	"panel.logout.description":
		"The link is shared: confirming signs out both bots. /logout signs out immediately.",

	/* Menu chrome, guard, and bot fallbacks */
	"menu.main": "🏠 Main menu",
	"menu.chooseAction": "Choose an action or return to the main menu.",
	"menu.actionUnavailable":
		"That menu entry is not available. Send /help for the menu.",
	"menu.callbackUnavailable":
		"That menu entry is not available. Send /help for a new menu.",
	"menu.actionDenied": "You do not have access to that action.",
	"menu.entryDenied": "You do not have access to that menu entry.",
	"menu.askRedirect":
		"🤖 Questions are answered by the AI chat bot (read-only). Open it and send your question there — or use /help here for the menu.",
	"menu.modelRedirect":
		"🤖 Model selection lives on the AI chat bot. Open it and send /model there.",
	"guard.callbackSignIn":
		"Sign in first: send /start for the login instructions.",
	"guard.privateChatOnly":
		"This bot only works in private chats. Open a private chat with the bot to use it.",
	"bot.errorGeneric":
		"⚠️ Something went wrong handling that. Please try again.",
	"bot.unknownCommand": "Unknown command. Send /help for the list.",
	"bot.sendHelp": "Send /help for the menu of what you can do here.",

	/* AI chat bot */
	"ai.helpTitle": "🤖 <b>MES AI chat bot</b> — you are signed in.",
	"ai.helpScope":
		"Ask me anything about the system: tickets, projects, attendance, leave, KPI, notifications.",
	"ai.helpReadOnly":
		"I only read — I never create, edit, approve or delete anything.",
	"ai.helpIntro": "Just type your question, or use:",
	"ai.cmdAsk": "/ask &lt;question&gt; — ask with a command",
	"ai.cmdModel": "/model — list or switch the AI model",
	"ai.cmdClear": "/clear — remove recent messages from this private chat",
	"ai.cmdLogout": "/logout — end this bot session",
	"ai.featuresOnMenuBot":
		"I only answer questions about the system. For commands like /tickets, /dashboard, /profile or /newticket, use the MES menu bot.",

	/* /notifications, /lookup, /tickets, /projects */
	"notifications.denied": "⛔ You do not have access to the notification log.",
	"notifications.none": "No notifications recorded yet.",
	"notifications.title": "<b>Recent notifications</b> ({total} total)",
	"lookup.title": "<b>Lookup</b> — pick a view:",
	"lookup.tickets": "/tickets [search] — job tickets",
	"lookup.projects": "/projects [search] — projects",
	"lookup.aiHint1":
		"Planning &amp; Performance information is available through the AI chat bot —",
	"lookup.aiHint2":
		"its agent answers with the same data these views show.",
	"tickets.none": "No tickets match.",
	"tickets.denied": "⛔ You do not have access to tickets.",
	"tickets.title": "<b>Tickets</b> ({total} total)",
	"projects.none": "No projects match.",
	"projects.denied": "⛔ You do not have access to projects.",
	"projects.title": "<b>Projects</b> ({total} total)",
	"value.active": "active",
	"value.inactive": "inactive",

	/* /newticket guided flow */
	"newticket.denied":
		"⛔ Creating job tickets is limited to Department Heads, HR Managers, Super Admins, and Tech Leads.",
	"newticket.start": "New ticket. Send the title (or /cancel to stop).",
	"newticket.titleEmpty":
		"The title cannot be empty. Send the title again:",
	"newticket.typePrompt": "Type? ({options})",
	"newticket.pickOne": "Pick one of: {options}",
	"newticket.priorityPrompt": "Priority? ({options})",
	"newticket.assigneesPrompt":
		"Assignees — emails or user codes, separated by commas (at least one):",
	"newticket.assigneesEmpty":
		"Send at least one assignee (email or user code):",
	"newticket.descriptionPrompt":
		"Description? Send it, or /skip to leave it empty.",
	"newticket.confirmTitle": "<b>Confirm the ticket</b>",
	"newticket.fieldTitle": "title: {value}",
	"newticket.fieldType": "type: {value}",
	"newticket.fieldPriority": "priority: {value}",
	"newticket.fieldAssignees": "assignees: {value}",
	"newticket.fieldDescription": "description: {value}",
	"newticket.confirmAsk": "Create it? (yes / no)",
	"newticket.confirmInvalid": "Send yes to create it, or no to cancel.",
	"newticket.cancelled": "Ticket creation cancelled. Nothing was created.",
	"newticket.sessionChanged":
		"Your session changed. Start again with /newticket.",
	"newticket.created": "✅ Ticket created: <b>{code}</b> — {title}",
	"newticket.authCancelled": "⛔ {reason} Ticket creation cancelled.",
	"newticket.domainError": "⛔ {reason}",
	"newticket.failed": "⚠️ Could not create the ticket. Please try again.",

	/* /audit and /status */
	"audit.denied": "⛔ You do not have access to the audit log.",
	"audit.none": "No audit entries recorded yet.",
	"audit.title": "<b>Audit log</b> ({total} total)",
	"status.denied": "⛔ Server status is limited to technical roles.",
	"status.title": "<b>Server status</b>",
	"status.env": "env: {value}",
	"status.uptime": "uptime: {minutes} min",
	"status.failedDeliveries": "failed deliveries (recent {recent}/{total}):",
	"status.none": "  none — all deliveries succeeded",
	"status.unknownError": "unknown",

	/* Table headers */

	/* /clear */
	"clear.privateOnly": "🧹 /clear works only in a private chat with the bot.",
	"clear.none":
		"🧹 Cleared this chat: no messages this bot is allowed to delete right now. Older or untracked messages can remain.",
	"clear.removed":
		"🧹 Cleared this chat: removed {count} recent messages. Older or untracked messages can remain.",

	/* /ask and /model */
	"ask.usage":
		"👋 Welcome! I'm the MES search assistant — a read-only agent: I can look things up, but I never create, edit, approve, or delete anything.\n\nUsage: /ask <question> — e.g. /ask which tickets are overdue this week?",
	"ask.budgetExhausted":
		"⛔ You have used all {limit} AI questions in this 30-day window. Try again after it rolls over, or ask an administrator.",
	"ask.unavailable": "⚠️ {reason}",
	"model.noneCached":
		"No models are cached yet. Ask an administrator to configure the AI endpoint, then try /model refresh.",
	"model.listTitle": "AI endpoints offer:",
	"model.switchHint": "Switch with: /model <id>",
	"model.stale":
		"\n⚠️ This list is over a day old — /model refresh to update.",
	"model.notConfigured":
		"AI search is not configured, so there is no catalog to refresh.",
	"model.refreshed":
		"Catalog refreshed: {count} model(s) available. /model lists them.",
	"model.refreshFailed":
		"⚠️ Could not reach the endpoint's catalog route. The previous list is kept.",
	"model.unknown":
		"❓ \"{model}\" is not in the current catalog. /model lists what the endpoint offers (or /model refresh to update it).",
	"model.set": "✅ Model set to {model} for your questions.",

	/* /language */
	"language.promptTitle": "🌐 Choose the bot language",
	"language.promptBody":
		"Pick the language the bot uses in this chat. You can change it any time with /language.",
	"language.optionEn": "English",
	"language.optionVi": "Tiếng Việt",
	"language.changed":
		"✅ Language set to {language}. Every reply in this chat will use it.",
	"language.invalidChoice":
		"Choose a language: /language en or /language vi.",

	/* Notification push wrapper */
	"push.header": "🔔 MES notification",

	/* Shared display values */
	"value.dash": "—",
} as const;

/** Every message id the bots can render; the Vietnamese catalog must cover all. */
export type MessageId = keyof typeof en;