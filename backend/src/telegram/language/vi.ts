/**
 * The Vietnamese message catalog.
 *
 * Typed as a full `Record<MessageId, string>` on purpose: a string that exists
 * in English but not here is a compile error, so a Vietnamese reader never
 * silently loses a surface. The runtime fallback in `./index.ts` still guards
 * the case a future edit type-checks around.
 */

import type { MessageId } from "./en";

export const vi: Record<MessageId, string> = {
	/* Pre-login surface (renderLoginPrompt) */
	"loginPrompt.title": "🔐 <b>Đăng nhập để dùng bot này</b>",
	"loginPrompt.step1":
		"1. Mở trang web MES → mục <b>Cài đặt → Telegram</b> và tạo mã liên kết.",
	"loginPrompt.step2": "2. Gửi mã vào đây: <code>/link LINK-XXXX</code>",
	"loginPrompt.clearHint":
		"Gửi <code>/clear</code> để xoá các tin nhắn gần đây mà bot được phép xoá (chỉ trong chat riêng).",
	"loginPrompt.fallback":
		"Cách dự phòng (nên dùng mã liên kết — đừng để mật khẩu trong chat):",
	"loginPrompt.fallbackCommand":
		"<code>/login email@mes.local mat-khau-cua-ban</code>",

	/* /link and /login */
	"link.usage":
		"Cách dùng: <code>/link LINK-XXXX</code> — tạo mã trong mục Cài đặt → Telegram trên trang web.",
	"link.invalid":
		"❌ Mã liên kết không hợp lệ, đã hết hạn hoặc đã được dùng. Hãy tạo mã mới trong Cài đặt → Telegram.",
	"link.inactive":
		"✅ Đã liên kết, nhưng tài khoản này không còn hoạt động. Hãy liên hệ quản trị viên.",
	"login.alreadySignedIn":
		"Bạn đã đăng nhập. Dùng /logout để đổi tài khoản.",
	"login.usage":
		"Cách dùng: <code>/login email@mes.local mat-khau-cua-ban</code> (nên dùng mã liên kết).",
	"login.invalidCredentials":
		"❌ Đăng nhập thất bại. Kiểm tra lại email/mã người dùng và mật khẩu rồi thử lại.",
	"logout.notSignedIn": "Bạn chưa đăng nhập trên bot này.",
	"logout.confirm":
		"👋 Đã đăng xuất {name} ({code}). Chat này không còn truy cập được hệ thống — kết nối lại bất cứ lúc nào bằng /link.",

	/* Signed-in help */
	"help.menuTitle": "<b>Bot menu MES</b> — bạn đã đăng nhập.",
	"help.askAi":
		"Có thắc mắc về hệ thống? Hãy hỏi bot chat AI (chỉ đọc).",
	"cmd.notifications": "/notifications — thông báo mới nhất của bạn",
	"cmd.lookup": "/lookup — thông tin công việc, kế hoạch, hiệu suất",
	"cmd.audit": "/audit — các bản ghi kiểm toán gần đây",
	"cmd.status": "/status — tình trạng máy chủ",
	"cmd.dashboard":
		"/dashboard — bạn là ai và việc gì đang chờ bạn",
	"cmd.profile": "/profile — tài khoản mà chat này đã liên kết",
	"cmd.newticket": "/newticket — tạo ticket công việc",
	"cmd.clear": "/clear — xoá các tin nhắn gần đây trong chat riêng này",
	"cmd.logout": "/logout — kết thúc phiên bot này",

	/* Dashboard and profile */
	"dashboard.department": "Phòng ban: {value}",
	"dashboard.openTickets": "ticket đang mở được giao cho bạn: {count}",
	"dashboard.notifications": "thông báo: {count}",
	"profile.title": "<b>Tài khoản MES của bạn</b>",
	"profile.name": "tên: {value}",
	"profile.userCode": "mã người dùng: {value}",
	"profile.email": "email: {value}",
	"profile.department": "phòng ban: {value}",
	"profile.roles": "vai trò: {value}",
	"profile.linkedSince": "liên kết từ: {value}",
	"profile.lastSeen": "truy cập gần nhất: {value}",
	"profile.telegram": "telegram: @{value}",

	/* Table, clipping, pagination */
	"clip.marker": "… (đã cắt bớt)",
	"page.footer": "\n<i>Trang {page}/{total}</i>",

	/* Menu keyboard: leaf actions */
	"action.dashboard": "📊 Mở bảng tổng hợp",
	"action.profile": "👤 Xem hồ sơ",
	"action.tickets": "🎫 Danh sách ticket",
	"action.projects": "📁 Danh sách dự án",
	"action.notifications": "🔔 Thông báo mới nhất",
	"action.audit": "🧾 Bản ghi kiểm toán gần đây",
	"action.status": "🩺 Tình trạng máy chủ",
	"action.newticket": "➕ Tạo ticket mới",
	"action.logout": "🚪 Xác nhận đăng xuất",
	"action.clear": "🧹 Dọn chat",
	"action.language": "🌐 Ngôn ngữ",

	/* Menu keyboard: command panels */
	"panel.dashboard.label": "📊 Bảng tổng hợp",
	"panel.dashboard.title": "📊 Bảng tổng hợp",
	"panel.dashboard.description":
		"Xem thông tin của bạn và các việc đang chờ bạn.",
	"panel.profile.label": "👤 Hồ sơ",
	"panel.profile.title": "👤 Hồ sơ",
	"panel.profile.description":
		"Xem tài khoản MES mà chat Telegram này đã liên kết.",
	"panel.tickets.label": "🎫 Ticket",
	"panel.tickets.title": "🎫 Ticket",
	"panel.tickets.description":
		"Xem các ticket được phép xem, tìm theo từ khoá, hoặc tạo ticket mới khi được phép.",
	"panel.projects.label": "📁 Dự án",
	"panel.projects.title": "📁 Dự án",
	"panel.projects.description":
		"Xem các dự án được phép xem hoặc tìm theo mã và tên.",
	"panel.notifications.label": "🔔 Thông báo",
	"panel.notifications.title": "🔔 Thông báo",
	"panel.notifications.description":
		"Đọc các bản ghi thông báo mới nhất mà vai trò của bạn được phép xem.",
	"panel.audit.label": "🧾 Nhật ký kiểm toán",
	"panel.audit.title": "🧾 Nhật ký kiểm toán",
	"panel.audit.description":
		"Đọc các bản ghi kiểm toán mới nhất mà vai trò của bạn được phép xem.",
	"panel.status.label": "🩺 Tình trạng máy chủ",
	"panel.status.title": "🩺 Tình trạng máy chủ",
	"panel.status.description":
		"Kiểm tra tình trạng dịch vụ và các lần gửi thất bại gần đây, không bao gồm thông tin bảo mật.",
	"panel.newticket.label": "➕ Ticket mới",
	"panel.newticket.title": "➕ Ticket mới",
	"panel.newticket.description":
		"Bắt đầu quy trình tạo ticket có hướng dẫn. Gửi /cancel bất cứ lúc nào để dừng.",
	"panel.help.label": "❓ Trợ giúp",
	"panel.help.title": "❓ Trợ giúp &amp; lệnh",
	"panel.help.description":
		"Xem lại các lệnh sau khi đăng nhập và nơi để hỏi bot chat AI chỉ đọc.",
	"panel.logout.label": "🚪 Đăng xuất",
	"panel.logout.title": "🚪 Đăng xuất",
	"panel.logout.description":
		"Liên kết là dùng chung: xác nhận sẽ đăng xuất cả hai bot. /logout đăng xuất ngay lập tức.",

	/* Menu chrome, guard, and bot fallbacks */
	"menu.main": "🏠 Menu chính",
	"menu.chooseAction": "Chọn một hành động hoặc quay lại menu chính.",
	"menu.actionUnavailable":
		"Mục menu này không khả dụng. Gửi /help để xem menu.",
	"menu.callbackUnavailable":
		"Mục menu này không khả dụng. Gửi /help để mở menu mới.",
	"menu.actionDenied": "Bạn không có quyền thực hiện hành động này.",
	"menu.entryDenied": "Bạn không có quyền mở mục menu này.",
	"menu.askRedirect":
		"🤖 Câu hỏi do bot chat AI trả lời (chỉ đọc). Mở bot đó và gửi câu hỏi tại đó — hoặc dùng /help ở đây để xem menu.",
	"menu.modelRedirect":
		"🤖 Việc chọn mô hình nằm ở bot chat AI. Mở bot đó và gửi /model tại đó.",
	"guard.callbackSignIn":
		"Hãy đăng nhập trước: gửi /start để xem hướng dẫn.",
	"guard.privateChatOnly":
		"Bot này chỉ hoạt động trong chat riêng. Hãy mở chat riêng với bot để sử dụng.",
	"bot.errorGeneric":
		"⚠️ Đã có lỗi khi xử lý yêu cầu đó. Vui lòng thử lại.",
	"bot.unknownCommand": "Lệnh không xác định. Gửi /help để xem danh sách.",
	"bot.sendHelp":
		"Gửi /help để xem menu những việc bạn có thể làm ở đây.",

	/* AI chat bot */
	"ai.helpTitle": "🤖 <b>Bot chat AI MES</b> — bạn đã đăng nhập.",
	"ai.helpScope":
		"Hỏi tôi bất cứ điều gì về hệ thống: ticket, dự án, chấm công, nghỉ phép, KPI, thông báo.",
	"ai.helpReadOnly":
		"Tôi chỉ đọc — tôi không tạo, sửa, duyệt hay xoá gì cả.",
	"ai.helpIntro": "Chỉ cần gõ câu hỏi, hoặc dùng:",
	"ai.cmdAsk": "/ask &lt;câu hỏi&gt; — hỏi kèm lệnh",
	"ai.cmdModel": "/model — liệt kê hoặc đổi mô hình AI",
	"ai.cmdClear": "/clear — xoá các tin nhắn gần đây trong chat riêng này",
	"ai.cmdLogout": "/logout — kết thúc phiên bot này",
	"ai.featuresOnMenuBot":
		"Tôi chỉ trả lời câu hỏi về hệ thống. Các lệnh như /tickets, /dashboard, /profile hay /newticket, hãy dùng bot menu MES.",

	/* /notifications, /lookup, /tickets, /projects */
	"notifications.denied": "⛔ Bạn không có quyền xem nhật ký thông báo.",
	"notifications.none": "Chưa có thông báo nào được ghi nhận.",
	"notifications.title": "<b>Thông báo gần đây</b> ({total} tổng)",
	"lookup.title": "<b>Tra cứu</b> — chọn một khung xem:",
	"lookup.tickets": "/tickets [từ khoá] — ticket công việc",
	"lookup.projects": "/projects [từ khoá] — dự án",
	"lookup.aiHint1":
		"Thông tin Kế hoạch &amp; Hiệu suất có sẵn qua bot chat AI —",
	"lookup.aiHint2":
		"agent của bot đó trả lời bằng đúng dữ liệu các khung xem này hiển thị.",
	"tickets.none": "Không có ticket nào khớp.",
	"tickets.denied": "⛔ Bạn không có quyền xem ticket.",
	"tickets.title": "<b>Ticket</b> ({total} tổng)",
	"projects.none": "Không có dự án nào khớp.",
	"projects.denied": "⛔ Bạn không có quyền xem dự án.",
	"projects.title": "<b>Dự án</b> ({total} tổng)",
	"value.active": "đang hoạt động",
	"value.inactive": "không hoạt động",

	/* /newticket guided flow */
	"newticket.denied":
		"⛔ Việc tạo ticket chỉ dành cho Trưởng phòng, Quản lý nhân sự, Quản trị tối cao và Trưởng nhóm kỹ thuật.",
	"newticket.start": "Ticket mới. Gửi tiêu đề (hoặc /cancel để dừng).",
	"newticket.titleEmpty":
		"Tiêu đề không được để trống. Gửi lại tiêu đề:",
	"newticket.typePrompt": "Loại? ({options})",
	"newticket.pickOne": "Chọn một trong: {options}",
	"newticket.priorityPrompt": "Mức ưu tiên? ({options})",
	"newticket.assigneesPrompt":
		"Người thực hiện — email hoặc mã người dùng, phân tách bằng dấu phẩy (ít nhất một người):",
	"newticket.assigneesEmpty":
		"Gửi ít nhất một người thực hiện (email hoặc mã người dùng):",
	"newticket.descriptionPrompt":
		"Mô tả? Gửi nội dung, hoặc /skip để bỏ trống.",
	"newticket.confirmTitle": "<b>Xác nhận ticket</b>",
	"newticket.fieldTitle": "tiêu đề: {value}",
	"newticket.fieldType": "loại: {value}",
	"newticket.fieldPriority": "mức ưu tiên: {value}",
	"newticket.fieldAssignees": "người thực hiện: {value}",
	"newticket.fieldDescription": "mô tả: {value}",
	"newticket.confirmAsk": "Tạo ticket? (có / không)",
	"newticket.confirmInvalid": "Gửi có để tạo ticket, hoặc không để huỷ.",
	"newticket.cancelled":
		"Đã huỷ tạo ticket. Không có gì được tạo.",
	"newticket.sessionChanged":
		"Phiên của bạn đã thay đổi. Bắt đầu lại với /newticket.",
	"newticket.created": "✅ Đã tạo ticket: <b>{code}</b> — {title}",
	"newticket.authCancelled": "⛔ {reason} Đã huỷ tạo ticket.",
	"newticket.domainError": "⛔ {reason}",
	"newticket.failed": "⚠️ Không thể tạo ticket. Vui lòng thử lại.",

	/* /audit and /status */
	"audit.denied": "⛔ Bạn không có quyền xem nhật ký kiểm toán.",
	"audit.none": "Chưa có bản ghi kiểm toán nào.",
	"audit.title": "<b>Nhật ký kiểm toán</b> ({total} tổng)",
	"status.denied": "⛔ Tình trạng máy chủ chỉ dành cho vai trò kỹ thuật.",
	"status.title": "<b>Tình trạng máy chủ</b>",
	"status.env": "môi trường: {value}",
	"status.uptime": "thời gian chạy: {minutes} phút",
	"status.failedDeliveries": "các lần gửi thất bại (gần đây {recent}/{total}):",
	"status.none": "  không — mọi lần gửi đều thành công",
	"status.unknownError": "không rõ",

	/* Table headers */

	/* /clear */
	"clear.privateOnly": "🧹 /clear chỉ hoạt động trong chat riêng với bot.",
	"clear.none":
		"🧹 Đã dọn chat: không có tin nhắn nào bot được phép xoá lúc này. Các tin nhắn cũ hơn hoặc chưa được theo dõi có thể vẫn còn.",
	"clear.removed":
		"🧹 Đã dọn chat: đã xoá {count} tin nhắn gần đây. Các tin nhắn cũ hơn hoặc chưa được theo dõi có thể vẫn còn.",

	/* /ask and /model */
	"ask.usage":
		"👋 Chào bạn! Tôi là trợ lý tìm kiếm MES — agent chỉ đọc: tôi có thể tra cứu, nhưng không bao giờ tạo, sửa, duyệt hay xoá gì.\n\nCách dùng: /ask <câu hỏi> — ví dụ: /ask tuần này có ticket nào quá hạn?",
	"ask.budgetExhausted":
		"⛔ Bạn đã dùng hết {limit} câu hỏi AI trong khoảng 30 ngày này. Thử lại sau khi hết hạn mức, hoặc hỏi quản trị viên.",
	"ask.unavailable": "⚠️ {reason}",
	"model.noneCached":
		"Chưa có mô hình nào trong bộ nhớ đệm. Hãy báo quản trị viên cấu hình điểm cuối AI, rồi thử /model refresh.",
	"model.listTitle": "Các điểm cuối AI cung cấp:",
	"model.switchHint": "Đổi bằng: /model <id>",
	"model.stale":
		"\n⚠️ Danh sách này đã hơn một ngày — /model refresh để cập nhật.",
	"model.notConfigured":
		"Tìm kiếm AI chưa được cấu hình nên không có danh mục để làm mới.",
	"model.refreshed":
		"Đã làm mới danh mục: có {count} mô hình. /model để liệt kê.",
	"model.refreshFailed":
		"⚠️ Không kết nối được tuyến danh mục của điểm cuối. Danh sách trước đó vẫn được giữ.",
	"model.unknown":
		"❓ \"{model}\" không có trong danh mục hiện tại. /model liệt kê những gì điểm cuối cung cấp (hoặc /model refresh để cập nhật).",
	"model.set": "✅ Đã đặt mô hình {model} cho câu hỏi của bạn.",

	/* /language */
	"language.promptTitle": "🌐 Chọn ngôn ngữ cho bot",
	"language.promptBody":
		"Chọn ngôn ngữ bot dùng trong chat này. Bạn có thể đổi bất cứ lúc nào bằng /language.",
	"language.optionEn": "English",
	"language.optionVi": "Tiếng Việt",
	"language.changed":
		"✅ Đã đặt ngôn ngữ: {language}. Mọi phản hồi trong chat này sẽ dùng ngôn ngữ này.",
	"language.invalidChoice":
		"Hãy chọn ngôn ngữ: /language en hoặc /language vi.",

	/* Notification push wrapper */
	"push.header": "🔔 Thông báo từ MES",

	/* Shared display values */
	"value.dash": "—",
};