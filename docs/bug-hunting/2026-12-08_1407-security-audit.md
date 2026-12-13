# Báo cáo audit bảo mật — MES Prototype

- **Ngày giờ tạo file:** 2026-12-08 14:07:30 (+07)
- **Nguồn đánh giá:** commit `74e18a7` (`main`), working tree sạch
- **Phạm vi:** toàn bộ codebase tự quản lý — `backend/` (Bun + Elysia + GraphQL + Drizzle/Postgres + better-auth), `frontend/` (Next.js 16), `mcp/`, `docker/`, Telegram bots (grammY + Vercel AI SDK), Shopify module
- **Phương pháp:** đọc source read-only, truy vết data-flow từ entry point đến sink; 6 vùng surface được quét song song (auth/session, authz GraphQL, file/export, injection & secrets, Telegram/MCP, client-side); mọi candidate đều được **tự đối chiếu lại source** trước khi ghi nhận. Không chạy server, không gửi request ngoài loopback, không sửa code.
- **Tổng số lỗ hổng ghi nhận: 30** — 3 High, 8 Medium, 15 Low, 4 Informational
- **Hệ quả dependency:** 36 advisory, **không có cái nào reachable trong production** (chi tiết §4)

> Thuật ngữ mức độ: **High** = phá vỡ hoàn toàn một kiểm soát an ninh với hậu quả thật; **Medium** = vi phạm biên giới tin cậy thật, blast radius hẹp hoặc cần điều kiện; **Low** = lộ nội bộ không nhạy cảm hoặc cần nỗ lực lớn cho lợi ích nhỏ; **Info** = quan sát được, tác động tối thiểu.

---

## 1. Tóm tắt theo mức độ

| # | Mức | Lỗ hổng | Vị trí chính |
|---|-----|---------|--------------|
| H1 | 🔴 High | Stored XSS: attachment SVG/HTML được phát **inline trên origin của app** | `backend/src/files/attachments.ts:699-713` |
| H2 | 🔴 High | IDOR: `GET /api/v1/exports/:id` không check chủ sở hữu | `backend/src/index.ts:241-277` |
| H3 | 🔴 High | Sentry gửi kèm **bearer session token** trong event lỗi | `backend/src/lib/sentry.ts:121-130` |
| M1 | 🟠 Medium | `updateUser` cho phép **tự cấp SUPER_ADMIN** | `backend/src/graphql/resolvers/settings.ts:242-246` |
| M2 | 🟠 Medium | Không rate-limit: brute-force login không giới hạn (HTTP + Telegram) | `backend/src/auth/index.ts:399`, `telegram/commands/login.ts:171` |
| M3 | 🟠 Medium | Self-approval: tự duyệt công việc/nghỉ phép/tăng ca của chính mình | `domain/tasks.ts:1346`, `domain/planning.ts:876-905` |
| M4 | 🟠 Medium | Tạo tài khoản **không cần xác thực** qua `/api/auth/sign-up/email` | `backend/src/index.ts:365` + `auth/index.ts:92-94` |
| M5 | 🟠 Medium | Download attachment bỏ qua scope của ticket (`mayDownload` luôn true) | `backend/src/files/attachments.ts:638,681` |
| M6 | 🟠 Medium | MTProto session string của Telegram nằm **plaintext trong localStorage** | `frontend/src/lib/telegram/session-bridge.ts:60-88` |
| M7 | 🟠 Medium | SSRF: `shoptifyConnectStore` nhận host tuỳ ý | `graphql/resolvers/shoptify.ts:178-181` |
| M8 | 🟠 Medium | Webhook Shopify không có chống replay + lộ store-existence oracle | `domain/shoptify/webhooks.ts:172-207` |
| L1 | 🟡 Low | Introspection bật + không giới hạn depth/complexity/page-size | `backend/src/graphql/index.ts:96-117` |
| L2 | 🟡 Low | Lỗi nội bộ (SQL/path) trả nguyên văn cho client | `backend/src/graphql/errors.ts:86-92` |
| L3 | 🟡 Low | CSV formula injection trong export | `backend/src/reports/exports.ts:604-609` |
| L4 | 🟡 Low | Thiếu security headers → clickjacking trên các trang đổi trạng thái | `frontend/next.config.ts`, `docker/Caddyfile` |
| L5 | 🟡 Low | Bot token + AI API key lưu **plaintext** trong DB | `backend/src/db/schema.ts:1081-1090` |
| L6 | 🟡 Low | `BETTER_AUTH_SECRET` yếu được chấp nhận (không kiểm tra entropy) | `backend/src/config.ts:411,437,573-579` |
| L7 | 🟡 Low | Bot phản hồi trong group chat (rò rỉ dữ liệu nội bộ) | `backend/src/telegram/guard.ts:37` |
| L8 | 🟡 Low | Notification broadcast cho **mọi** linked chat, bỏ qua `recipient` | `domain/notifications.ts:377-388` |
| L9 | 🟡 Low | Compose prod public Postgres/Garage/Mailpit ra 0.0.0.0; HTTP không TLS | `docker/docker-compose.prod.yml`, `docker/Caddyfile` |
| L10 | 🟡 Low | Dot-segment traversal ở proxy `/api/mes/files/*` | `frontend/src/app/api/mes/files/[...key]/route.ts:46-52` |
| L11 | 🟡 Low | CSV/XLSX import: không kiểm tra magic bytes (denylist extension) | `backend/src/files/attachments.ts:38-130` |
| L12 | 🟡 Low | `nextUserCode` dùng COUNT+1 (cùng bug class đã fix cho task code) | `backend/src/auth/index.ts:212-215` |
| L13 | 🟡 Low | No rate limit trên `requestPasswordReset` (email bombing) | `backend/src/auth/index.ts:484-512` |
| L14 | 🟡 Low | OAuth callback: state không TTL, HMAC bỏ qua được, so sánh không constant-time | `domain/shoptify/store-connect.ts:107-128` |
| L15 | 🟡 Low | Audit `ipAddress` lấy từ `x-forwarded-for` không kiểm tra proxy | `backend/src/graphql/index.ts:87` |
| I1 | ⚪ Info | Account deactivated trả lời riêng biệt (oracle yếu) | `backend/src/auth/index.ts:415-420` |
| I2 | ⚪ Info | Session token lưu plaintext (default better-auth); `viewer.session.token` echo lại | `backend/src/auth/index.ts:278`, `resolvers/auth.ts:82-83` |
| I3 | ⚪ Info | `userCode` login: contract mismatch, đường mã hoá chết | `schema.ts:183-186`, `auth.ts:99` |
| I4 | ⚪ Info | MCP: `claim/resolve_bug_report` không có bước xác nhận | `mcp/src/tools.ts:145-193` |

---

## 2. Chi tiết từng lỗ hổng

### 🔴 H1 — Stored XSS: attachment phát inline trên origin của app

**Vị trí:** `backend/src/files/attachments.ts:84` (`svg: "image"`), `:583-592` (lưu contentType do client khai báo), `:699-713` (phát lại nguyên văn); `frontend/src/app/api/mes/files/[...key]/route.ts:33-38` (relay header nguyên văn).

**Bằng chứng:**
- `contentTypeOf(file)` trả về type **do client khai báo** từ multipart part; lưu thẳng vào `attachments.mimeType`.
- Download: `headers["content-type"] = contentType` — không có `X-Content-Type-Options: nosniff`, `content-disposition` chỉ đặt khi `?download=1`, mặc định **inline**.
- `FAMILY_BY_EXTENSION` không có `html/htm` → check nhất quán bị skip; `svg` thuộc `image` nên hợp lệ và **script trong SVG chạy khi mở inline**.
- `mayDownload` (H5/M5) trả `true` cho mọi owner type trừ `BUG_REPORT` → bất kỳ user đăng nhập nào cũng mở được URL này.

**Chuỗi tấn công:** upload `evil.svg` (hoặc `evil.html` khai `text/html`) lên ticket mình được quyền → mở `https://app/api/mes/files/tasks/<id>/<uuid>-evil.svg` bằng session nạn nhân → script chạy **trên origin sở hữu cookie `mes_session`** → `fetch('/api/mes/graphql', {credentials:'include'})` cho phép hành động đầy đủ quyền của nạn nhân.

**Mức độ:** High. **Độ tin cậy:** High (chứng minh bằng source; các test chỉ cover nhánh BUG_REPORT).

**Phương án xử lý:**
1. Đặt `X-Content-Type-Options: nosniff` trên mọi response file (một dòng, hiệu quả ngay với SVG/HTML cũ).
2. Buộc `content-disposition: attachment` cho mọi type không nằm trong allowlist hiển thị inline (image/png…, application/pdf) — hoặc đơn giản hoá: chỉ `?inline=1` cho ảnh/pdf.
3. Chuyển upload sang **allowlist** extension + sniff magic bytes (PDF `%PDF`, PNG `\x89PNG`, JPEG, ZIP `PK`), từ bỏ denylist.
4. Fallback content-type theo **server-side sniff** khi row không có `mimeType`.
5. Thêm CSP baseline cho app (xem L4).

---

### 🔴 H2 — IDOR: download mọi export artifact của người khác

**Vị trí:** `backend/src/index.ts:241-277`; cột chủ sở hữu tồn tại: `backend/src/db/schema.ts:1053` (`userId`).

**Bằng chứng:** route chỉ kiểm tra "có session hợp lệ":
```ts
if (!token || !(await resolveSession(db, token))) { set.status = 401; ... }
const [artifact] = await db.select().from(exportArtifacts)
  .where(eq(exportArtifacts.id, params.id)).limit(1);   // chỉ theo id
const bytes = await readFile(artifact.storagePath);   // stream, không check gì
```
Trong khi generation **có** kiểm soát scope (`reports/exports.ts` gọi `authorize` + `taskVisible`/`scopedPersonalUserId` trước khi persist). Artifact không bao giờ bị xoá/expire → id tồn tại vĩnh viễn trên disk.

**Hậu quả:** mọi user đăng nhập (EMPLOYEE) tải được audit workbook (TECHNICAL-only), KPI PDF, attendance/schedule export của toàn công ty — hoàn toàn bypass operation-level gate. **Điều kiện:** cần biết id (UUIDv4, khó đoán; lộ qua link chia sẻ nội bộ, screenshot, log, Sentry breadcrumb — đều là đường lộ thực tế trong dùng nội bộ).

**Mức độ:** High. **Độ tin cậy:** High (check verifiably absent; route anh em `files` cho thấy intent).

**Phương án xử lý:**
1. Thêm so sánh chủ sở hữu: `artifact.userId !== sessionViewer.id` → 404 (trả 404 như "không tồn tại" để không xác nhận).
2. Hoặc xác thực lại theo role: cho phép SUPER_ADMIN, còn lại 404.
3. Thêm TTL/cleanup job cho `export_artifacts` (ví dụ 7 ngày) để giảm bề mặt.
4. Đặt các route REST này ra sau một helper chung `requireOwnedRecord(ctx, table, id, ownerColumn)` để không lặp lại.

---

### 🔴 H3 — Sentry gửi kèm bearer token của user trong event lỗi

**Vị trí:** `backend/src/lib/sentry.ts:121-130`; scrubber chỉ scrub `event.request.headers` (`:38-46`) và `event.extra` (`:72`).

**Bằng chứng:**
```ts
Sentry.captureException(error, {
  contexts: { request: { ..., headers: Object.fromEntries(request.headers.entries()) } }  // ← authorization thô
```
`sentryOnRequest` cũng set scope context với toàn bộ headers (`:109-113`). Sentry SDK merge scope context vào `event.contexts`, mà `beforeSend` không chạm tới `event.contexts` → token đi thẳng tới Sentry (third-party SaaS).

**Hậu quả:** bất kỳ request nào lỗi (401/403/500, malformed JSON) với header `Authorization: Bearer <session-token>` làm lộ token sống cho Sentry → **chiếm quyền account** của user đó. Chỉ áp dụng khi `SENTRY_DSN` được cấu hình (production).

**Phương án xử lý:**
1. Trong `beforeSend`, scrub cả `event.contexts?.request?.headers` (method/url/status code thì giữ).
2. Tốt hơn: không gửi headers vào context nữa — giữ method/url/status, bỏ hẳn `headers`.
3. Áp dụng cho cả `frontend/sentry.*.config.ts` (cùng pattern).

---

### 🟠 M1 — `updateUser` cho phép tự cấp SUPER_ADMIN

**Vị trí:** `backend/src/graphql/access.ts:187-190` (`updateUser` = ACCOUNT_MANAGERS gồm **HR_MANAGER**), `backend/src/domain/settings.ts:506-576`.

**Bằng chứng:** nhánh roleCodes chỉ validate "mã role tồn tại" (`resolveRoleRows`), rồi xoá/ghi lại toàn bộ `userRoles`. Không có: (a) kiểm tra actor có được cấp role đó không, (b) chống tự leo thang, (c) chống tước role admin cuối cùng (`deactivateUser` cũng vậy).

**Hậu quả:** HR_MANAGER → `updateUser(input:{id: <self>, roleCodes:["SUPER_ADMIN"]})` → thành SUPER_ADMIN không cần ai duyệt; audit ghi như cập nhật routine.

**Phương án xử lý:**
1. Chỉ SUPER_ADMIN được cấp role SUPER_ADMIN/TECH_LEAD (bảng "role có thể cấp" theo role của actor).
2. Chặn tự thay đổi roleCodes của chính mình (yêu cầu super-admin khác).
3. Guard `deactivateUser`: không cho tắt/vô hiệu hoá super-admin cuối cùng hoặc chính mình.
4. Ghi audit action riêng `user.role_escalation` để phân biệt.

---

### 🟠 M2 — Không rate limiting: brute-force không giới hạn

**Vị trí:** `backend/src/auth/index.ts:399` (`auth.api.signInEmail`); `backend/src/telegram/commands/login.ts:171` (`verifyCredentials`).

**Bằng chứng:** better-auth **có** limiter mặc định (`/sign-in*` 3/10s) nhưng nó chạy trong router `onRequest` (`node_modules/better-auth/dist/api/index.mjs:172`); `auth.api.*` gọi trực tiếp dispatch endpoint → không qua hook đó. MES không có limiter nào (grep toàn bộ `backend/src`: chỉ có `rateLimited()` error factory không ai raise). Trên Telegram, `/login` cũng không có counter → mỗi lần đoán đúng `upsertLink` gắn danh tính Telegram **của attacker** vào account nạn nhân → toàn bộ surface của account đó thuộc attacker.

**Hậu quả:** credential stuffing / password spraying, không lockout, không telemetry. Chỉ có anti-enumeration (dummy hash) là có.

**Phương án xử lý:**
1. Thêm limiter trên GraphQL `login`/`changePassword`/`requestPasswordReset` và trên `/login` Telegram: đếm theo identity + IP, cửa sổ trượT (sliding window), exponential backoff, lockout tạm.
2. Tiểu nỗ lực: một bảng `auth_attempts` + middleware Elysia áp cho các operation đó.
3. Ghi log + cảnh báo khi vượt ngưỡng.

---

### 🟠 M3 — Self-approval (thiếu tách quyền duyệt)

**Vị trí:** `domain/tasks.ts:1346-1358` (`approveTask` chỉ check `state === "PEN"`); `domain/planning.ts:876-905` (`reviewLeave` chỉ `assertUserInScope`); `reviewOvertime` cùng shape; `reviewTaskCompletionRequest` tương tự.

**Bằng chứng:** `cancelTask` **có** guard `!isApprover(ctx) && task.assignedTo !== actor.id` (`domain/tasks.ts:~1535`) — sự bất đối xứng chứng minh đây là thiếu sót, không phải thiết kế. `createTask` cho phép giao cho chính mình; DEPT_HEAD tự file leave cho mình rồi tự duyệt → ghi ledger USAGE + KPI points cho chính mình.

**Phương án xử lý:** từ chối khi `actor.id === requester/assignee` ở `approveTask`, `reviewLeave`, `reviewOvertime`, `reviewTaskCompletionRequest` (trả `FORBIDDEN` rõ ràng), không chỉ dựa vào scope.

---

### 🟠 M4 — Tạo tài khoản không xác thực qua `/api/auth/sign-up/email`

**Vị trí:** `backend/src/index.ts:365` (`.all("/api/auth/*", ({request}) => auth.handler(request))` — không guard) + `backend/src/auth/index.ts:92-94` (không có `disableSignUp`).

**Bằng chứng:** thiết kế giả định "MES never calls the library's sign-up endpoint" (comment `auth/index.ts:155-157`) nhưng endpoint **reachable**: bất kỳ client nào cũng POST tạo được row trong `user`/`account` (isActive=true, không có role → `authorize()` chặn mọi data op).

**Hậu quả:** không rò dữ liệu trực tiếp, nhưng: tạo foothold role-less, chiếm trước email/userCode gây `CONFLICT` khi admin tạo user thật, phá mô hình provisioning bằng audit.

**Phương án xử lý:** thêm `disableSignUp: true` (hoặc guard route `/api/auth/*` trên session admin). Cân nhắc migrate: chỉ giữ `/api/auth/sign-out` và các endpoint cần thiết.

---

### 🟠 M5 — Download attachment bỏ qua scope của ticket

**Vị trí:** `backend/src/files/attachments.ts:638` (`if (row.ownerType !== "BUG_REPORT") return true;`), `:681` (`if (row && !mayDownload(...))`), `:689`.

**Bằng chứng:** upload **có** scope (`requireViewerAndTicket` → `authorize(ctx,"tasks")` → `requireTaskRow(ctx, scope, taskId)`), download thì không. Khi `row` không tồn tại (orphan object do insert thất bại), guard bị skip hoàn toàn và `store.read(key)` chạy với key tuỳ ý → bucket-read primitive cho user đăng nhập. Violation ticket documents (upload path từ chối PERSONAL scope) cũng bị phát cho bất kỳ ai biết key.

**Phương án xử lý:**
1. Phân quyền download đồng bộ upload: resolve owner (ticket/violation/pending/bug-report) rồi `authorize` + kiểm tra scope của record.
2. Bắt buộc có `attachments` row (404 khi không có row) — không bao giờ đọc key không có record.
3. Ràng buộc key vào allowlist prefix (`tasks/`, `violations/`, `bug-reports/`, `pending/`) + regex `[A-Za-z0-9._/-]`, từ chối `..`.
4. Bỏ double-decode: `index.ts:328` decode `decodeURIComponent` lên trên `params["*"]` đã decode sẵn.

---

### 🟠 M6 — MTProto session string plaintext trong localStorage

**Vị trí:** `frontend/src/lib/telegram/session-bridge.ts:60-88` (`account<N>` trong `window.localStorage`), cùng origin với app.

**Hậu quả:** session MES được bảo vệ đúng (httpOnly cookie), nhưng credential Telegram lâu dời (auth keys, salts) nằm plaintext trên cùng origin → bất kỳ script nào chạy được trên origin (XSS, dependency độc hại, extension) có thể replay → **chiếm quyền account Telegram** của user. Hiện chưa có sink XSS (H1 sẽ tạo ra sink!), nên đây là khoản nợ rủi ro khuếch đại.

**Phương án xử lý:** chuyển Telegram sang iframe cross-origin riêng (origin độc lập, không chia cookie/app), hoặc lưu blob phía server theo viewer-scoped key; tối thiểu là cảnh báo + tách origin cho vendored telegram-web.

---

### 🟠 M7 — SSRF qua `shoptifyConnectStore`

**Vị trí:** `graphql/resolvers/shoptify.ts:178-181` → `domain/shoptify/store-connect.ts:185-197`.

**Bằng chứng:** `shopDomain` là `String!` không validate (schema.ts:1254,1419,1720); `connectManualToken` tạo client trỏ host tuỳ ý rồi `probe.request(...)` fetch server-side; response (`shop.name/currency`) được persist. OAuth callback (`oauth.routes.ts:74-96`) không xác thực, và `exchangeCodeForToken` POST `client_secret` tới `https://${shop}` — với state-row planted bởi TECHNICAL sẽ trỏ secret ra host attacker.

**Phương án xử lý:** validate `shopDomain` phải là `<name>.myshopify.com` (regex chặt, reject IP/literal/port); chỉ fetch HTTPS, chặn IP nội bộ/link-local; kiểm tra chữ ký callback **trước** mọi thứ khác (xem M8).

---

### 🟠 M8 — Webhook Shopify không chống replay + store oracle

**Vị trí:** `domain/shoptify/webhooks.ts:172-207`.

**Phân tích:** HMAC raw-body + `timingSafeEqual` **đúng** (fail-closed, có test). Nhưng: (a) không có nonce/timestamp/idempotency → signed request replay vô hạn (domain ghi idempotent nên hậu quả giới hạn ở việc áp lại dữ liệu cũ đã ký); (b) 404-store vs 401-signature trả **trước** HMAC → kẻ không xác thực liệt kê được shop nào đang kết nối.

**Phương án xử lý:** chuyển store lookup sang **sau** verify HMAC; ghi `shopify_webhook_id` với unique index để chặn replay; từ chối timestamp quá cũ.

---

## 3. Low / Informational (tóm tắt)

| # | Vấn đề | Bằng chứng | Phương án xử lý |
|---|--------|-----------|-----------------|
| L1 | Introspection bật, không depth/complexity limit, một số list không clamp page-size | `graphql/index.ts:96-117` (chỉ `validate` chuẩn); settings resolvers không dùng `clampPageArgs` | Thêm `NoSchemaIntrospectionCustomRule` (môi trường production), depth-limit rule + complexity budget; áp `clampPageArgs` cho `users`/`systemAuditLogs`/`notifications` |
| L2 | Lỗi nội bộ (SQL/path/driver) trả nguyên văn | `graphql/errors.ts:86-92` (`errors.internal(message)`); `normalizeErrorCodes` giữ message | Chỉ trả message của `DomainError`; lỗi không xác định trả text tĩnh + correlation id, chi tiết chỉ vào log |
| L3 | CSV formula injection (`=`/`+`/`-`/`@` đầu cell) | `reports/exports.ts:604-609` chỉ quote khi có `"`/`,`/newline | Prefix `'` (hoặc `="..."`) cho cell bắt đầu bằng các ký tự này ở CSV |
| L4 | Thiếu security headers | `frontend/next.config.ts` không có `headers()`; `docker/Caddyfile` không đặt CSP/HSTS/XFO/nosniff/Referrer-Policy | Thêm CSP baseline + `X-Content-Type-Options: nosniff` + `X-Frame-Options: DENY`/`frame-ancestors` + Referrer-Policy ở Caddy và/hoặc Next headers |
| L5 | Bot token + AI API key plaintext | `db/schema.ts:1081-1090` (text columns) — so với Shopify đã AES-256-GCM (`shoptify/core.ts:77-116`) | Mã hoá at rest như Shopify; migrate dữ liệu cũ; scrub log |
| L6 | Secret yếu được chấp nhận (không kiểm tra entropy) | `config.ts:411,437,573-579` (chỉ chặn empty + 1 placeholder cụ thể) | Thêm độ dài/entropy tối thiểu (≥32 ký tự) cho `BETTER_AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`; fail-fast nếu không đạt |
| L7 | Bot trả lời trong group/channel | `telegram/guard.ts:37` key theo `from.id`; chỉ `/clear` giới hạn private | Giới hạn mọi command và AI chat trong `chat.type === "private"` (hoặc allowlist chat id) |
| L8 | Notification broadcast cho mọi linked chat | `domain/notifications.ts:377-388` + `telegram/sender.ts:66-98` bỏ qua `recipient` trên row | Truyền recipient filter vào push; chỉ gửi cho link của user liên quan |
| L9 | Compose prod public DB/object-store ra 0.0.0.0; HTTP không TLS | `docker-compose.prod.yml:18-38` (`5432:5432`, `3900/3903`, `1025/8025`); `Caddyfile` `auto_https off` | Bind loopback cho các service nội bộ; bật TLS/terminate; tách compose dev/prod |
| L10 | Dot-segment traversal ở proxy download | `frontend/.../files/[...key]/route.ts:46-52` (`encodeURIComponent("..")` = `".."`, fetch normalise) | Reject segment `.`/`..`; validate key trước khi proxy |
| L11 | Upload không sniff magic bytes (denylist + double-ext) | `files/attachments.ts:38-130,167-171` | Allowlist extension + magic-byte check (xem H1) |
| L12 | `nextUserCode` dùng COUNT+1 | `auth/index.ts:212-215` | Giống fix vừa làm cho task code: max+1 với length-first ordering + retry ở insert boundary |
| L13 | `requestPasswordReset` không throttle | `auth/index.ts:498` (cùng bypass như M2) | Áp limiter chung (xem M2) |
| L14 | OAuth callback: state không TTL, HMAC bỏ qua được, so sánh `!==` | `store-connect.ts:107-128` | State 10 phút + single-use; **bắt buộc** verify HMAC; dùng `timingSafeEqual` |
| L15 | Audit `ipAddress` từ `x-forwarded-for` không kiểm tra proxy | `graphql/index.ts:87`, `files/attachments.ts:276` | Chỉ tin header khi proxy trusted, hoặc ghi raw kèm nguồn |
| I1 | Account deactivated trả lời riêng biệt | `auth/index.ts:415-420` | Trả message trung tính |
| I2 | Session token plaintext + `viewer.session.token` echo lại | `auth/index.ts:278`, `resolvers/auth.ts:82-83` | Gỡ field khỏi response (không cần thiết) |
| I3 | `userCode` login: contract mismatch, đường mã hoá chết | `schema.ts:183-186`, `auth.ts:99` | Sửa schema `LoginInput` hoặc bỏ UI userCode |
| I4 | MCP claim/resolve không có bước xác nhận | `mcp/src/tools.ts:145-193` | Thêm confirm step/human-in-the-loop cho tool mutate |

---

## 4. Kết quả audit dependencies (bun audit)

| Advisory | Package | Reachable trong production? |
|---|---|---|
| Zip Slip (high) `unzipper@0.10.14` ← exceljs | backend | ❌ **Không** — exceljs chỉ dùng `unzip.Parse({forceStream:true})` (in-memory), không dùng `Extract` (ghi file). Xác minh trong `node_modules/exceljs/lib/stream/xlsx/workbook-reader.js:82` |
| cross-spawn critical (Windows-only) | frontend | ❌ Không — dev-dependency của shadcn CLI |
| rollup / terser / esbuild / glob / minimatch / body-parser / hono | frontend | ❌ Build tooling, dev server, hoặc instrumentation dev |
| @opentelemetry/instrumentation-* (db.user span) | cả hai | ⚠️ Chỉ khi bật tracing đầy đủ — thông tin user DB vào span attribute. Harden trước khi bật traces ở production |

**Hành động:** vẫn chạy `bun audit fix` để giảm nhiễu, và pin/ghi nhận SBOM; **không** có advisory production-critical cần vá gấp.

---

## 5. Các vùng đã kiểm tra Sạch (ghi nhận để khỏi quét lại)

- **SQL injection:** không có `sql.raw`/`$queryRaw`/string-concat vào query; mọi `sql\`\`` là DDL hằng hoặc tham số bound.
- **Command injection / eval:** zero `child_process`/`exec`/`spawn`/`eval`/`new Function` trong `backend/src`, `mcp/src`, `frontend/src`.
- **Better-auth session:** `resolveSession` xử lý đúng expired/revoked/deactivated; mọi bearer entry đều verify DB.
- **Function-level authz:** 127 operation trong schema ↔ 119 `OPERATIONS` policy; **8 operation không có policy chính xác là nhóm auth** (login/logout/reset/viewer…) và được kiểm tra riêng — đúng public/self-scoped.
- **Object-level authz:** violations/tasks/planning/kpi/bugReports/exports đều apply scope trong domain (ví dụ `violations.ts:257,302`; `tasks.ts:642-648`).
- **SSE stream:** frame chỉ chứa tên area, không payload/id (`events/stream.ts:65-67`) → không phải lỗ hổng.
- **SSE:** `/api/v1/events` yêu cầu session; không lộ record.
- **Import engine (XLSX/CSV):** strict DD/MM/YYYY, enum allowlist, 2MB cap, transactional commit, phân quyền APPROVERS.
- **Telegram bot guard:** chat chưa link không reach được gì; AI tools đều read-only, không có field identity nào trong schema (không xảy ra privilege confusion); prompt-injection chỉ ảnh hưởng tới câu trả lời, không leo quyền; reply không dùng `parse_mode` cho output model.
- **MCP:** authority ủy quyền qua bearer token của API; token thiếu → fail startup by design.
- **Frontend:** không có XSS sink (`dangerouslySetInnerHTML` chỉ cho script hằng compile-time); token trong httpOnly cookie, logout xoá; không open redirect; không secret trong bundle.
- **Seed password:** `seed.ts` từ chối chạy ngoài dev/test (`:1648-1649`).
- **Export XLSX formula injection:** **false positive** — exceljs ghi string cell, không evaluate formula (`lib/doc/cell.js` `Value.getType`).
- **Sentry frontend scrubber:** scrub đúng nhưng cũng bỏ sót `contexts` (xem H3).
- **`/api/v1/exports/:id` + SSE + files đều qua session** — hạt giống IDOR duy nhất là H2.
- **Pre-paint theme script:** không có đường taint.

---

## 6. Thứ tự ưu tiên vá (đề xuất)

**P0 — 1 sprint, chặn chuỗi khai thác thật:**
1. H1 (nosniff + disposition + magic-byte allowlist) — chặn stored XSS trên origin app
2. H3 (scrub Sentry contexts) — một dòng, chặn rò token
3. H2 (ownership check exports route) — chặn IDOR dữ liệu nhạy cảm

**P1 — 1–2 sprint:**
4. M1 (role-grant guard + last-admin) — chặn leo thang quyền
5. M2 + L13 (rate limiting cho login/reset/telegram) — chặn brute-force/email bomb
6. M4 (disableSignUp) — một dòng config
7. M5 + download authz + key allowlist — chặn cross-scope read
8. M3 (từ chối self-approval)

**P2 — kỳ vọng/kỹ thuật:**
9. M6 (tách origin Telegram), M7 (validate shopDomain), M8 (replay/HMAC order)
10. L1–L5, L9 (headers, error masking, CSV formula, encrypt bot tokens, compose binding)
11. L6 (entropy gate secret) — đổi secret đồng thời
12. L7–L15, I1–I4 theo năng lực

---

## 7. Các điểm cần xác minh trên môi trường chạy (không audit được từ source)

1. **H3:** với `SENTRY_DSN` bật, gửi request lỗi kèm `Authorization: Bearer canary-token`, kiểm tra event ở Sentry có chứa token không.
2. **H1:** upload `poc.svg` chứa script rồi mở URL attachment ở session thứ hai; xác nhận script chạy (Collector nhận request).
3. **H2:** tạo export bằng role có quyền, rồi `GET /api/v1/exports/<id>` bằng token EMPLOYEE khác → kỳ vọng 200 (hiện đang sai).
4. **M4:** `POST /api/auth/sign-up/email` không auth → 200 + token; `viewer` không có role, data op FORBIDDEN.
5. **M2:** 200 lần `mutation{login}` sai mật khẩu → không 429, không chậm.
6. **M1:** HR_MANAGER `updateUser(id:self, roleCodes:["SUPER_ADMIN"])` → `viewer.roleCodes` chứa SUPER_ADMIN.
7. **M5:** user PERSONAL scope request key attachment của ticket department khác → 200.
8. **L1:** POST `{__schema{types{name}}}` không auth → trả schema đầy đủ.

---

*Báo cáo được tạo tự động bởi quy trình audit source-first (đọc source, truy vết data-flow, đối chiếu chéo 6 vùng surface). Không có request nào được gửi tới hệ thống đang chạy trong quá trình audit.*