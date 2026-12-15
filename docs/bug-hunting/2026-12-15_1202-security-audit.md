# Báo cáo audit bảo mật — MES Prototype (lần 2)

- **Ngày giờ tạo file:** 2026-12-15 12:02 (+07)
- **Nguồn đánh giá:** commit `93bf61a` (`main`) **+ working tree chưa commit** (RBAC department layer, bản sửa test — các kết luận về RBAC department áp cho working tree hiện tại)
- **Phạm vi:** toàn bộ codebase tự quản lý — `backend/` (Bun + Elysia + GraphQL + Drizzle/Postgres + better-auth), `frontend/` (Next.js 16), `mcp/`, `docker/`, Telegram bots (grammY + Vercel AI SDK), Shopify module
- **Phương pháp:** đọc source **read-only**, không chạy server, không gửi request, không sửa code. 5 nhánh review song song (auth/session, GraphQL authz + RBAC, file/upload/export, Shopify–Telegram–MCP, frontend), **mọi candidate đều được đối chiếu lại trực tiếp trong source trước khi ghi nhận**; các khẳng định phụ thuộc môi trường (deployment/dependency) được đánh dấu *needs-validation*.
- **Đối chiếu với lần audit trước:** `2026-12-08_1407-security-audit.md` (commit `74e18a7`) — toàn bộ 30 mục cũ được kiểm tra lại trạng thái.
- **Tổng số mục ghi nhận lần này: 32** — 4 High, 11 Medium, 13 Low, 4 Informational

> Thuật ngữ mức độ: **High** = phá vỡ hoàn toàn một kiểm soát an ninh với hậu quả thật; **Medium** = vi phạm biên giới tin cậy thật, blast radius hẹp hoặc cần điều kiện; **Low** = lộ nội bộ không nhạy cảm hoặc cần nỗ lực lớn cho lợi ích nhỏ; **Info** = quan sát được, tác động tối thiểu.

---

## 0. Kết luận nhanh

Lần audit trước đã kích hoạt một loạt sửa lỗi thật (H1, H2, H3, M4, M5, M7, L8–L10, L12, L14, L15 đều **đã đóng**). Tuy nhiên:

1. **M1/M2 “đã sửa” nhưng chưa chặt**: guard chống tự cấp SUPER_ADMIN chỉ áp cho `updateUser`, còn `createUser` và `updateUserPermissions(roleCodes)` mở lại đúng lỗ hổng đó; throttle đăng nhập được viết xong nhưng **không bao giờ chạy** vì IP truyền vào luôn là `null` — cả hai vẫn là High.
2. **Tính năng mới (RBAC department layer, Telegram session bridge, attachment serving) mang vào các lỗi mới**: department grant rơi về scope `ALL`, bridge nhận `postMessage` từ mọi origin, adoption attachment không kiểm tra chủ sở hữu.
3. **Một lỗi chức năng bảo mật thực**: `requestPasswordReset` nổ `TypeError` khi chạy ẩn danh — **luồng khôi phục mật khẩu hiện đang chết**.

---

## 1. Tóm tắt theo mức độ

| # | Mức | Lỗ hổng | Vị trí chính |
|---|-----|---------|--------------|
| N1 | 🔴 High | Throttle đăng nhập **chết**: IP truyền vào luôn `null`, `clientAddress` không tồn tại trong Elysia | `backend/src/graphql/resolvers/auth.ts:108`, `src/index.ts:238-240`, `src/auth/throttle.ts:71` |
| N2 | 🔴 High | Telegram `/login` **không throttle** (import có, gọi không có) → spray mật khẩu qua bot | `backend/src/telegram/commands/login.ts:12,172` |
| N3 | 🔴 High | `createUser` cho phép HR_MANAGER tạo tài khoản **SUPER_ADMIN** | `backend/src/domain/settings.ts:489-525`, `src/graphql/access.ts:404-408` |
| N4 | 🔴 High | `updateUserPermissions(roleCodes)` ghi lại `user_roles` không guard → tự cấp/đè SUPER_ADMIN | `backend/src/domain/settings.ts:1706-1766` |
| N5 | 🟠 Medium | `requestPasswordReset` nổ `TypeError: ctx.session` null → **khôi phục mật khẩu chết** | `backend/src/graphql/resolvers/auth.ts:163` |
| N6 | 🟠 Medium | `/api/auth/change-email` của better-auth mở, bỏ qua cửa chặn mật khẩu mà app tự thiết kế | `backend/src/index.ts:393`, `src/auth/index.ts:151-153` |
| N7 | 🟠 Medium | Reset mật khẩu (cả self-service lẫn admin) **không thu hồi session** cũ | `backend/src/auth/index.ts:926-990` |
| N8 | 🟠 Medium | `requestEmailChange` xác minh mật khẩu không throttle → password oracle cho kẻ giữ session | `backend/src/auth/index.ts:750-760` |
| N9 | 🟠 Medium | Attachment “adoption” không kiểm tra chủ sở hữu → đọc chéo scope + **xoá bằng chứng** khỏi record gốc | `backend/src/domain/tasks.ts:744-755`, `src/domain/planning.ts:811-818` |
| N10 | 🟠 Medium | RBAC department: quyền cấp qua department rơi về scope **ALL**; các list Rbac/Audit không áp scope | `backend/src/graphql/access.ts:1510-1517`, `src/domain/settings.ts:1025,1077,1781` |
| N11 | 🟠 Medium | Guard “SUPER_ADMIN cuối cùng” chỉ chạy khi **actor** là SUPER_ADMIN → HR xoá được admin cuối | `backend/src/domain/settings.ts:713-732` |
| N12 | 🟠 Medium | Telegram session bridge nhận `postMessage` **mọi origin** → bind tài khoản Telegram của kẻ tấn công vào nạn nhân | `frontend/src/lib/telegram/session-bridge.ts:198-218` |
| N13 | 🟠 Medium | Shopify webhook: HMAC chỉ phủ body; `topic`/`shop-domain`/dedup header **không được ký**, secret dùng chung | `backend/src/domain/shoptify/webhooks.ts:87-89,170-264`, `store-connect.ts:337` |
| N14 | 🟠 Medium | SSRF: `webhookUrl` thông báo lưu và fetch không validate scheme/host | `backend/src/domain/settings.ts:2189`, `src/domain/notifications.ts:370-384` |
| N15 | 🟠 Medium | Token reset/verify-email nằm trong **query string** vẫn bay về Sentry (H3 chỉ fix header) | `backend/src/lib/sentry.ts:173-201`, `frontend/sentry.client.config.ts` |
| N16 | 🟡 Low | Duyệt chính yêu cầu gia hạn deadline của mình (`reviewTaskRequest`) — M3 sót | `backend/src/domain/tasks.ts:2263-2300` |
| N17 | 🟡 Low | AI tools Telegram đọc KPI **bỏ qua `authorize`** → DENY cá nhân không có hiệu lực trên bot | `backend/src/telegram/ai/tools.ts:96-131` |
| N18 | 🟡 Low | `/link` `/login` `/logout` chạy trước guard → bind chat id nhóm, lộ push riêng tư vào group | `backend/src/telegram/bot.ts:79-80`, `commands/login.ts:94-102` |
| N19 | 🟡 Low | CSV formula injection còn ở 2 writer (shoptify export, audit-log CSV) — L3 sót | `backend/src/domain/shoptify/exports.ts:446-455`, `resolvers/audit-log.ts:144-148` |
| N20 | 🟡 Low | Blob session Telegram (đã giải mã) gửi `postMessage` với `targetOrigin: "*"` | `frontend/src/lib/telegram/session-bridge.ts:67-75` |
| N21 | 🟡 Low | Download attachment ticket vi phạm bỏ qua invariant DRAFT (bản nháp riêng tư của issuer) | `backend/src/files/attachments.ts:830-846` |
| N22 | 🟡 Low | Secret Telegram lưu **plaintext khi thiếu key**; `botToken` legacy luôn plaintext — L5 sót | `backend/src/domain/settings.ts:2285-2296,2185` |
| N23 | 🟡 Low | `rbacPeople`/`users`/`notifications` không qua `clampPageArgs` — L1 sót | `backend/src/graphql/resolvers/settings.ts:110-137,180-191` |
| N24 | 🟡 Low | MCP `confirm` token suy ra được từ chính tham số → không phải human-in-the-loop | `mcp/src/tools.ts:148-171,185-204` |
| N25 | 🟡 Low | Lỗi gửi mail reset trả **nguyên văn** cho caller ẩn danh (topology nội bộ + oracle) | `backend/src/auth/index.ts:636-643` |
| N26 | 🟡 Low | Security headers chỉ có trên 1/3 đường deploy; CSP cho phép `unsafe-inline`/`eval` — L4 sót | `docker/Caddyfile:20-26,67-72`, `frontend/next.config.ts` |
| N27 | 🟡 Low | Next proxy parse body (multipart/JSON) **không giới hạn** trước khi auth | `frontend/src/app/api/mes/files/route.ts:50-55`, `graphql/route.ts:21-25` |
| N28 | 🟡 Low | XLSX import chỉ cap **kích thước nén** → zip bomb phình trong tiến trình API | `backend/src/reports/schedule.ts:97,191-243` |
| N29 | ⚪ Info | Login bằng `userCode` vẫn chết (contract email-only) — I3 sót | `backend/src/graphql/schema.ts:186-189`, `frontend/src/app/api/mes/session/route.ts:80-82` |
| N30 | ⚪ Info | `updateUserPermissions` authorize nhầm tên op (`"updateRolePermissions"`) → policy entry chết | `backend/src/graphql/resolvers/settings.ts:352` |
| N31 | ⚪ Info | `shoptifyConnectStore` đọc lại bằng domain thô sau khi connect thành công → INTERNAL với input mixed-case | `backend/src/graphql/resolvers/shoptify.ts:235-238` |
| N32 | ⚪ Info | Hardening: media/audio không có magic-byte check; `BETTER_AUTH_SECRET` không kiểm entropy; schema `viewer.session.token` lệch contract | `backend/src/files/attachments.ts:166-207`, `src/config.ts:456-471`, `src/graphql/schema.ts:172` |

---

## 2. Trạng thái 30 mục của lần audit trước

| Mục cũ | Trạng thái hiện tại | Ghi chú |
|---|---|---|
| H1 stored XSS attachment | ✅ **ĐÃ FIX** | Allowlist extension + magic bytes (`attachments.ts:46,198,368`), `nosniff` + inline chỉ cho `INLINE_SAFE_TYPES` (`:917-928`); SVG/HTML không thể inline |
| H2 IDOR export | ✅ **ĐÃ FIX** | `index.ts:285-293` owner/SUPER_ADMIN, 404 cả hai hướng |
| H3 Sentry mang bearer token | ✅ **ĐÃ FIX** (còn N15 cho URL) | `sentry.ts:121-144` scrub headers/contexts/breadcrumbs/extra/tags |
| M1 tự cấp SUPER_ADMIN | 🔁 **REGRESSION** | Guard chỉ còn ở `updateUser` (`settings.ts:591-608`); `createUser` và `updateUserPermissions(roleCodes)` mở lại → **N3/N4** |
| M2 brute-force không giới hạn | ❌ **VẪN CÓ** | Throttle đã viết nhưng không bao giờ chạy (N1); Telegram không gọi throttle (N2) |
| M3 self-approval | ✅ FIX 4/5 đường | Còn `reviewTaskRequest` → **N16** |
| M4 sign-up mở | ✅ **ĐÃ FIX** | `auth/index.ts:103` `disableSignUp: config.env !== "test"` |
| M5 download bỏ scope ticket | ✅ **ĐÃ FIX** | `mayDownload` giải quyết mọi owner type (`attachments.ts:775-848`) |
| M6 MTProto session trong localStorage | ✅ **ĐÃ FIX** | `writeSessionBlob` no-op (`session-bridge.ts:105`); còn N12/N20 ở biên postMessage |
| M7 SSRF shoptifyConnectStore | ✅ **ĐÃ FIX** | Regex `*.myshopify.com` (`store-connect.ts:64-76`), token chỉ POST tới host đã validate |
| M8 webhook không replay-guard | 🔁 **ĐỔI HÌNH** | Dedup/timestamp thêm rồi nhưng nằm ở header **không được ký** và bỏ qua khi thiếu header → **N13** |
| L1 introspection + no caps | 🔶 **MỘT PHẦN** | Introspection chặn ở prod (`graphql/index.ts:45-70`); page caps còn hổng → **N23** |
| L2 lỗi nội bộ trả client | ✅ **ĐÃ FIX** | `errors.ts:86-96` static message + ref id |
| L3 CSV formula injection | ❌ **VẪN CÓ** (2 writer) | `reports/` đã neutralize; shoptify + audit CSV chưa → **N19** |
| L4 thiếu security headers | 🔶 **MỘT PHẦN** | Caddy site có tên đầy đủ; `next.config.ts` không có `headers()`, site `:80` fallback trống → **N26** |
| L5 token plaintext | 🔶 **MỘT PHẦN** | AES-GCM khi có key; không key thì plaintext lặng lẽ, `botToken` legacy luôn plaintext → **N22** |
| L6 secret yếu | 🔶 Cải thiện, không report | `config.ts:456-471` đòi ≥32 ký tự + chặn placeholder; không entropy nhưng không attacker-reachable |
| L7 bot trả lời trong group | ✅ FIX command surface | Guard chặn mọi non-private (`guard.ts:37-47`); 3 lệnh pre-guard còn chạy group → **N18** |
| L8 broadcast mọi chat | ✅ **ĐÃ FIX** | `notifications.ts:394-398` filter theo recipient |
| L9 compose public DB/Garage/Mailpit | ✅ **ĐÃ FIX** | `docker-compose.prod.yml` chỉ bind `127.0.0.1` |
| L10 dot-segment traversal proxy | ✅ **ĐÃ FIX** | `validateKey` allowlist + re-encode từng segment (`[...key]/route.ts:61-89`) |
| L11 upload không magic bytes | ✅ **ĐÃ FIX** | Allowlist + sniff (`attachments.ts:339-379`); media/audio chưa có magic bytes (N32, hardening) |
| L12 nextUserCode COUNT+1 | ✅ **ĐÃ FIX** | `auth/index.ts:223-231` max+1 theo `desc` |
| L13 requestPasswordReset không throttle | 🔁 **ĐỔI HÌNH** | Throttle tồn tại nhưng luồng chết hoàn toàn vì N5 (crash trước khi gửi) và N1 (IP null) |
| L14 OAuth state yếu | ✅ **ĐÃ FIX** | TTL 10 phút, single-use, HMAC bắt buộc, `timingSafeEqual` (`store-connect.ts:140-176`) |
| L15 audit ipAddress từ XFF | ✅ **ĐÃ FIX** | `graphql/index.ts:135` dùng `clientIp` do server cấp (nhưng nguồn cấp này chết — xem N1) |
| I1 deactivated trả lời riêng | 🔶 Chấp nhận được | Chỉ khác biệt sau mật khẩu đúng, không trả session |
| I2 session token echo | ✅ **ĐÃ FIX** | `resolvers/auth.ts:87-99` bỏ `token` khỏi viewer |
| I3 userCode login chết | ⚪ **VẪN CÓ** | `LoginInput` email-only, frontend gửi `{userCode}` → **N29** |
| I4 MCP thiếu confirm | 🔶 Mitigation không hiệu lực | `confirm` = chuỗi suy ra được từ tham số → **N24** |

---

## 3. Chi tiết các lỗ hổng mới

### 🔴 N1 — Throttle đăng nhập chết: IP truyền vào luôn `null`

**Vị trí:** `backend/src/graphql/resolvers/auth.ts:108` (login), `:163` (reset), `:193` (changePassword); `backend/src/index.ts:238-240`; `backend/src/auth/index.ts:499-502`; `backend/src/auth/throttle.ts:71`

**Bằng chứng:**
- Resolver login truyền `ctx.session?.ipAddress ?? null` — `login` là operation **công khai** nên `ctx.session` luôn `null` → `signIn` bỏ qua `checkThrottle`/`recordFailure` ở **mọi** attempt:

```ts
// resolvers/auth.ts:108
ctx.session?.ipAddress ?? null,
// auth/index.ts:499
if (ipAddress) {
    const blocked = await checkThrottle(db, input.email, ipAddress);
```
- Nguồn IP server-side cũng chết: `clientIp: (request as { clientAddress?: string | null }).clientAddress ?? null` — `Request` của Elysia không có property này (API thật là `server.requestIP(request)`); `MES_TRUSTED_PROXIES` được parse (`config.ts:526`) nhưng **không được tham chiếu ở đâu cả**.
- Compiler xác nhận: `bunx tsc --noEmit` báo 5 lỗi đúng ở các dòng này (`TS18047 'ctx.session' is possibly 'null'`, `TS2345 string | null`) — `tsc` không phải gate trong pipeline.
- Hai lỗi latent nữa trong chính throttle: sau khi lock hết hạn, `lockedUntil` vẫn truthy nên điều kiện `failureCount >= MAX_FAILURES && !row.lockedUntil` không bao giờ khóa lại lần nữa (`throttle.ts:71`); identity là chuỗi email **thô** (`Victim@x`, ` victim@x` là counter khác nhau).

**Tác động:** brute-force/spray mật khẩu không giới hạn từ internet, không telemetry, không backoff — đích là SUPER_ADMIN thì chiếm quyền admin toàn hệ thống. M2 của lần trước coi như chưa từng được sửa.

**Sửa nhỏ nhất:** truyền `ctx.request.ipAddress` (từ `server.requestIP(request)?.address`) thay cho `ctx.session?.ipAddress`; áp trustedProxies; coi `lockedUntil <= now` là hết hạn; normalize identity `.trim().toLowerCase()`; đưa `tsc --noEmit` vào CI.

---

### 🔴 N2 — Telegram `/login` không throttle → ATO bền vững

**Vị trí:** `backend/src/telegram/commands/login.ts:12` (import), `:172` (verify)

**Bằng chứng:**

```ts
import { checkThrottle, recordFailure, recordSuccess } from "../../auth/throttle"; // :12 — không ai gọi
...
const viewer = await verifyCredentials(db, identifier, password); // :172
if (!viewer) { await ctx.reply(invalidCredentials(ctx.lang)); return; }
await upsertLink(db, { userId: viewer.id, telegramUserId: String(ctx.from?.id ?? ""), ... });
```

`checkThrottle`/`recordFailure`/`recordSuccess` không được gọi ở bất kỳ đâu trong `backend/src/telegram/` (grep chỉ thấy dòng import). `verifyCredentials` dùng dummy-hash để chống timing oracle (`auth/index.ts:473-476`) nhưng không đếm attempt. Bất kỳ user Telegram nào cũng có thể mở DM với bot (bot public) và `/login victim@corp.test <guess>` vô hạn.

**Tác động:** khác N1 ở chỗ thành công **không chỉ đăng nhập** mà `upsertLink` gắn vĩnh viễn Telegram user của kẻ tấn công vào tài khoản nạn nhân — vượt qua cả việc đổi mật khẩu sau này (link không bị thu hồi khi reset, xem N7).

**Sửa nhỏ nhất:** bọc `:172` bằng `checkThrottle(db, String(ctx.from.id), "telegram")` / `recordFailure` / `recordSuccess` (schema `auth_attempts.identity` đã ghi chú hỗ trợ chat id), và thu hồi `telegram_links` khi reset mật khẩu.

---

### 🔴 N3 — `createUser` cho phép HR_MANAGER đúc SUPER_ADMIN (M1 regression)

**Vị trí:** `backend/src/domain/settings.ts:449-530`; gate `backend/src/graphql/access.ts:404-408`; mặc định quyền `backend/src/db/permission-matrix.ts:310-322`

**Bằng chứng:** `createUser` ghi `user_roles` từ `resolveRoleRows(ctx, input.roleCodes)` — hàm này **chỉ kiểm tra role tồn tại**. `OPERATIONS.createUser` = `roles: [SUPER_ADMIN, HR_MANAGER], permission: "settings.users.manage"`, và `authorize` **bỏ qua `roles` khi có `permission`** (`access.ts:1550-1560`). HR_MANAGER mặc định giữ `settings.users.manage` (matrix chỉ trừ rbac/webhook/telegram/org/audit-log/shoptify/review). Guard “chỉ SUPER_ADMIN được cấp SUPER_ADMIN/TECH_LEAD” tồn tại duy nhất ở `updateUser` (`settings.ts:591-608`), không có ở đây. `requireEmailVerification: false` nên account tạo ra login được ngay.

**Chuỗi tấn công:** HR (quyền quản trị người dùng hợp lệ) →
```graphql
mutation { createUser(input:{ email:"x@corp", userCode:"R-9999", fullName:"x",
  departmentId:"<any>", password:"Known#123", roleCodes:["SUPER_ADMIN"] }){ id } }
```
→ login bằng mật khẩu vừa đặt → super-admin.

**Sửa nhỏ nhất:** trích `assertMayGrantRoles(ctx, targetUserId, roleCodes)` (giống guard của `updateUser`) và gọi từ **cả ba** đường: `createUser`, `updateUser`, `updateUserPermissions`.

---

### 🔴 N4 — `updateUserPermissions(roleCodes)` ghi lại roles không guard

**Vị trí:** `backend/src/domain/settings.ts:1706-1766`; resolver `backend/src/graphql/resolvers/settings.ts:352-355`; schema `backend/src/graphql/schema.ts:377-383`

**Bằng chứng:** trường mới `roleCodes` của mutation RBAC person-save xóa rồi ghi lại `user_roles` cho **bất kỳ** target nào — không cấm tự đổi (guard `updateUser` có), không kiểm tra cấp cao (`SUPER_ADMIN`/`TECH_LEAD`), không có guard admin cuối. Phần guard duy nhất chỉ là “không tự deny quyền RBAC của chính mình” (`settings.ts:1724-1731`).

```ts
if (roleRows) {
  await ctx.db.delete(userRoles).where(eq(userRoles.userId, userId));
  await ctx.db.insert(userRoles).values(...);
}
```

**Chuỗi tấn công (TECH_LEAD, có `settings.rbac.manage`):**
```graphql
mutation { updateUserPermissions(input:{ userId:"<self>", grants:[], denies:[],
  roleCodes:["SUPER_ADMIN"] }){ roleCodes } }
```
→ request kế tiếp mang role SUPER_ADMIN. Ngược lại, gọi lên super admin thật với `roleCodes:["EMPLOYEE"]` là **đè bẹp** admin mà không chạm guard nào.

**Sửa nhỏ nhất:** dùng chung `assertMayGrantRoles` của N3 + cấm `viewer.id === userId` khi `roleCodes` xuất hiện + thêm “không strip SUPER_ADMIN cuối”.

---

### 🟠 N5 — `requestPasswordReset` nổ `TypeError` khi chạy ẩn danh

**Vị trí:** `backend/src/graphql/resolvers/auth.ts:150-165`

**Bằng chứng:**

```ts
return requestPasswordReset(auth, ctx.db, ctx.config, { ... }, ctx.session.ipAddress);
```

`ctx.session` kiểu `ResolvedSession | null` (`graphql/context.ts:69`), operation này công khai (người cần reset đích thân **không có** session) → `TypeError: null is not an object` → `INTERNAL` cho caller. `tsc` báo `TS18047` đúng dòng này — code không thể chạy đúng trong bất kỳ môi trường nào.

**Tác động:** luồng khôi phục duy nhất của hệ thống chết hoàn toàn; người bị khóa tài khoản không thể tự phục hồi; thiết kế “neutral response” cũng vô nghĩa vì response là crash. Đây vừa là bug bảo mật vừa là bug chức năng nghiêm trọng.

**Sửa nhỏ nhất:** `ctx.request.ipAddress ?? null` (như N1) hoặc `ctx.session?.ipAddress ?? null` ở cả `:163` và `:193`.

---

### 🟠 N6 — `/api/auth/change-email` mở, bỏ qua cửa chặn mật khẩu của app

**Vị trí:** `backend/src/index.ts:393` (`.all("/api/auth/*", …)`), `backend/src/auth/index.ts:151-153` (`changeEmail.enabled: true`)

**Bằng chứng:** app tự thiết kế luồng đổi email phải xác minh mật khẩu hiện tại (`requestEmailChange`, `auth/index.ts:682-760`) và ghi rõ lý do trong comment. Nhưng endpoint thư viện `POST /api/auth/change-email` vẫn truy cập được qua `.all("/api/auth/*")`, chỉ cần **session hợp lệ** (middleware sensitive session — không yêu cầu re-auth). Endpoint này gửi token xác minh tới **địa chỉ mới** và áp đổi sau khi xác minh (hành vi better-auth 1.7.10, đã đối chiếu trong `better-auth/dist/api/routes/update-user.mjs`).

**Chuỗi tấn công:** kẻ giữ bearer token (leak từ log/Sentry, máy dùng chung, token sống sót sau đổi mật khẩu — xem N7) → `POST /api/auth/change-email {"newEmail":"attacker@…"}` → tự xác minh → quên mật khẩu trên địa chỉ mới → **ATO** mà không cần mật khẩu.

**Mức độ:** Medium — *needs-validation* ở bước chạy thật (chỉ phụ thuộc cấu hình better-auth, không phụ thuộc deployment), nhưng biên vi phạm là rõ: một endpoint authenticated tồn tại song song với luồng có guard, và cái không có guard mới là cửa vào.

**Sửa nhỏ nhất:** cho phép `/api/auth/*` chỉ những endpoint app thực sự dùng (`sign-out`, `verify-email`, …) qua path allowlist trong handler `.all`, hoặc tắt `changeEmail.enabled` và để GraphQL flow gọi thư viện nội bộ.

---

### 🟠 N7 — Reset mật khẩu không thu hồi session cũ

**Vị trí:** `backend/src/auth/index.ts:926-945` (`resetPassword`), `:954-990` (`setUserPassword`); config `emailAndPassword` (`:97-138`)

**Bằng chứng:** cả hai đường đều chỉ ghi `account.password` mới, không xóa bất kỳ dòng `session` nào; config không set `revokeSessionsOnPasswordReset`. Đối lập: `changePassword` chủ động `revokeOtherSessions: true` (`:573`) — ý định là rõ ràng, hai đường còn lại bị sót.

**Tác động:** kẻ đang giữ session (N1/N2/N6, máy dùng chung) không bị đuổi khi nạn nhân thực hiện đúng hành động khôi phục — session sống tiếp tới hết hạn (7 ngày). Với `setUserPassword` (admin reset) thì kẻ bị khóa/vô hiệu hóa... vẫn giữ phiên cũ nếu session chưa bị check `isActive` (nhờ `loadViewer` re-check `isActive` thì mất hiệu lực khi tài khoản bị deactivate — nhưng khi chỉ reset mật khẩu thì không).

**Sửa nhỏ nhất:** thêm `revokeSessionsOnPasswordReset: true` vào `emailAndPassword`; trong `setUserPassword` thêm `db.delete(session).where(eq(session.userId, input.userId))`.

---

### 🟠 N8 — `requestEmailChange` là password oracle không throttle

**Vị trí:** `backend/src/auth/index.ts:750-760`; resolver `backend/src/graphql/resolvers/auth.ts:203-216`

**Bằng chứng:** hàm xác minh `currentPassword` bằng `verifyPassword` rồi trả `VALIDATION_FAILED` phân biệt được, không có `checkThrottle`/`recordFailure` nào trong hàm (khác `changePassword` ở `:564-567` có throttle). Resolver cũng không bù.

**Tác động:** một session bị chiếm (hoặc XSS same-origin gọi qua `/api/mes/graphql`) brute-force mật khẩu của chủ tài khoản không giới hạn; thành công thì đi tiếp N6/N7 để ATO. Hiện tại login throttle — nơi phòng thủ duy nhất — cũng đang chết (N1).

**Sửa nhỏ nhất:** gọi `checkThrottle(db, viewer.email, ip)` trước `verifyPassword`, `recordFailure` khi sai, `recordSuccess` khi đúng; truyền IP từ resolver (gắn với N1).

---

### 🟠 N9 — Attachment “adoption” không kiểm tra chủ sở hữu (đọc chéo scope + xoá bằng chứng)

**Vị trí:** `backend/src/domain/tasks.ts:744-755` (gọi tại `:1263, :1319, :1652, :1733, :2022-2027, :2205-2209`); `backend/src/domain/planning.ts:811-818`

**Bằng chứng:**

```ts
// tasks.ts:744
export async function linkAttachments(ctx, ids, ownerId, ownerType) {
  if (!ids || ids.length === 0) return;
  await ctx.db.update(attachments).set({ ownerType, ownerId })
    .where(inArray(attachments.id, ids));   // không lọc uploadedBy / owner
}
```

Đối chứng ngay trong repo — `bugReports.ts:147-172` làm **đúng**: yêu cầu `ownerType = PENDING ∧ ownerId = viewer.id ∧ uploadedBy = viewer.id`, thiếu một row là throw. Các lời gọi của tasks/planning nhận `attachmentIds` do client gửi mà không đối chiếu.

**Chuỗi tấn công (EMPLOYEE):** giữ một attachment id `X` nằm ngoài scope (vi-phạm PDF của phòng khác, evidence của request khác) →
```graphql
mutation { submitTaskCompletionRequest(input:{ taskId:"<ticket của tôi>", scope:FULL_JOB,
  title:"x", attachmentIds:["X"] }) { id } }
```
→ row `X` bị ghi lại thành `TASK_COMPLETION_REQUEST` của tôi → `{ task(id:"<ticket của tôi>"){ journey { attachments { url } } } }` trả **storage key**, và `GET /api/mes/files/<key>` qua nhánh completion của `mayDownload` (chỉ nhìn ticket của tôi) → đọc được tài liệu. Đồng thời file **biến mất** khỏi record gốc — phá hoại bằng chứng, audit chỉ ghi một insert bình thường.

**Điều kiện:** phải biết id (UUID) — id chỉ lộ cho người đã đọc được owner, nên đây là primitive “scope-loss/retention” hơn là enumeration mù. Với id đã lộ (chuyển phòng ban, đổi người phụ trách, reviewer bị rút quyền, ảnh chụp màn hình được chia sẻ) thì khai thác thật.

**Sửa nhỏ nhất:** một helper có guard dùng chung cho mọi điểm adoption:
```sql
WHERE id IN (...) AND uploaded_by = :viewer
  AND (owner_type='PENDING' AND owner_id=:viewer
       OR owner_type='TASK' AND owner_id=:taskHiệnTại)
```
và `throw VALIDATION_FAILED` khi `rows.length !== ids.length` (mirror `assertOwnedPendingImages`).

---

### 🟠 N10 — RBAC department grant rơi về scope ALL; các list mới không áp scope

**Vị trí:** `backend/src/graphql/access.ts:1510-1517` (+ `:1436-1443`); `backend/src/domain/settings.ts:1025,1077,1781-1806,1265-1285`; UI `frontend/src/components/settings/rbac-department-dialog.tsx:118-155`

**Bằng chứng:** comment của chính `resolveScope` ghi “A department grant acts inside the department”, nhưng code:

```ts
if (viewer.departmentGrants?.has(policy.permission) &&
    Object.values(policy.scope).includes("DEPARTMENT_ONLY")) {
  return "DEPARTMENT_ONLY";
}
return broadestScope(policy.scope) ?? "PERSONAL";   // TECHNICAL_SCOPE => "ALL"
```

175 operation dùng `TECHNICAL_SCOPE` (không có `DEPARTMENT_ONLY` trong map) → capability đến từ department layer được trả scope **ALL** — ngược đúng ý thiết kế. Và các resolver mới không áp scope dù đã có: `rbacPeople`/`rbacDepartments` không truyền audience (`resolvers/settings.ts:180-191`; so sánh `users` ở `:110-137` có `scopedDepartmentId`/`scopedUserId`), `listSystemAuditLogs` chỉ lọc theo filter client. `updateDepartmentPermissions` nhận **mọi** code trong catalog (chỉ kiểm tồn tại — `settings.ts:1265-1285`), gồm cả `settings.rbac.manage`.

**Chuỗi tấn công:** SUPER_ADMIN tick `settings.rbac.manage` cho department “IT” (hành động thoạt nhìn vô hại) → mọi thành viên IT, kể cả `EMPLOYEE`, vượt `authorize(ctx,"updateUserPermissions")`/`("rbacPeople")`, thấy toàn bộ users/roles/audit org-wide, và chạy N4 để lên SUPER_ADMIN. Vector độc lập: HR có `settings.users.manage` **tự chuyển mình** vào department mang grant (`updateUser` cho phép đổi `departmentId`, không cấm self) rồi dùng N4.

**Sửa nhỏ nhất:** (a) capability nguồn department không bao giờ rộng hơn `DEPARTMENT_ONLY`; (b) từ chối code quản trị (`settings.*`, `auditlog.*`) trong `updateDepartmentPermissions` trừ khi operation có `DEPARTMENT_ONLY`; (c) truyền `scopedDepartmentId`/`scopedUserId` vào 3 list đọc; (d) cấm tự đổi `departmentId` vào department mang grant qua `updateUser` của non-admin.

---

### 🟠 N11 — Guard “SUPER_ADMIN cuối cùng” chỉ nhìn role của actor

**Vị trí:** `backend/src/domain/settings.ts:713-732`

**Bằng chứng:**

```ts
if (target.isActive && hasRole(ctx, "SUPER_ADMIN")) {   // role của người GỌI
  const superAdmins = ...;
  if (superAdmins.length === 1 && superAdmins[0].userId === userId) throw ...
}
```

HR_MANAGER (không phải SUPER_ADMIN) gọi `deactivateUser(userId: "<SUPER_ADMIN duy nhất>")` nhảy qua toàn bộ khối guard và vô hiệu hóa admin cuối cùng (guard `viewer.id === userId` chỉ chặn tự deactivate).

**Tác động:** mất vĩnh viễn khả năng quản trị (không ai còn cấp được role; chỉ phục hồi bằng DB). Ghép với N3 thì đây là công cụ takeover: deactivation admin hiện tại → tạo SUPER_ADMIN của mình.

**Sửa nhỏ nhất:** tính role trên **target** (`join userRoles` cho `userId`) thay vì actor; giữ check actor cho trường hợp tự deactivate (đã chặn riêng).

---

### 🟠 N12 — Telegram session bridge nhận postMessage từ mọi origin

**Vị trí:** `frontend/src/lib/telegram/session-bridge.ts:198-218`; wiring `frontend/src/lib/telegram/provider.tsx:100-113`; backend tin client `backend/src/telegram-accounts/accounts.ts:248+`

**Bằng chứng:**

```ts
const handleMessage = (event: MessageEvent) => {
  if (event.data?.type !== "mes:telegram:session") return;
  const { slot, blob } = event.data;
  ... // không có event.origin, không có event.source
  await onChange(slot, blob);
```

Không kiểm tra `event.origin` cũng như `event.source` (file chị em `theme-sync.ts` có lọc theo selector). Handler được mount khi Telegram module đang mở (`provider.tsx:100`, guard `mounted`), và `captureSession` (`telegram-controller.ts:248-256`) → `saveAccount` → `linkTelegramAccount` — backend nhận `profile.telegramUserId` do client khai, không có bằng chứng sở hữu ngoài chính session string client đưa vào.

**Chuỗi tấn công:** nạn nhân đang mở trang Telegram của MES → truy cập `evil.example` → `w = window.open("https://mes.example/telegram")` → kẻ tấn công loop `w.postMessage({type:"mes:telegram:session", slot:1, blob:<session MTProto của mình>}, "*")` → mutation upsert thành công: `telegram_accounts` có dòng của nạn nhân chứa danh tính/auth key của kẻ tấn công; frame tiếp đó chạy **tài khoản Telegram của kẻ tấn công** trên phiên nạn nhân.

**Tác động:** mạo danh trong UI (nạn nhân gửi tin nhắn từ tài khoản của kẻ tấn công), lộ luồng chat giả mạo, và event audit `telegram_account.link` ghi vào tên nạn nhân.

**Sửa nhỏ nhất:** `SessionWatchOptions` nhận `expectedOrigin` + `frame` và từ chối `event.origin !== TELEGRAM_WEB_ORIGIN || event.source !== frame.contentWindow`; backend từ chối link khi `telegramUserId` khác binding hiện có của slot mà không có bước xác nhận re-link.

---

### 🟠 N13 — Shopify webhook: HMAC chỉ phủ body, routing header không được ký, secret dùng chung (M8 đổi hình)

**Vị trí:** `backend/src/domain/shoptify/webhooks.ts:87-89, 170-264`; `backend/src/domain/shoptify/store-connect.ts:337`

**Bằng chứng:**

```ts
export function computeWebhookHmac(rawBody, secret) {  // chỉ rawBody
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}
...
const store = await intake.resolveStore(request.shopDomain);   // từ header KHÔNG ký
...
await intake.publish(request.topic, request.shopDomain, payload); // topic KHÔNG ký
```

`webhookSecret` của mọi store là **cùng một** app secret (`webhook.apiSecretKey`, `store-connect.ts:337`). Replay-guard nằm ở `x-shopify-webhook-id` / `x-shopify-event-time` — hai header Shopify cũng **không ký**, và cả hai bị **bỏ qua khi thiếu** (`if (request.webhookId)`, `if (request.timestamp)`).

**Chuỗi tấn công:** với một cặp body+HMAC hợp lệ (từ bất kỳ store nào, kể cả store của kẻ tấn công tự kết nối): đổi `X-Shopify-Shop-Domain` sang store khác và `X-Shopify-Topic` tùy ý → chữ ký vẫn hợp lệ → `app/uninstalled` vô hiệu hóa store người khác, `products/delete` xóa dữ liệu mirror, re-label `orders/create` → `orders/updated` ghi đè dữ liệu store khác. Bỏ hai header replay = phát lại vô hạn (handlers idempotent theo Shopify id nên hậu quả chủ yếu là notification trùng, không hủy dữ liệu).

**Mức độ:** Medium — cần sở hữu một cặp signed body (proxy chặn giữa, log, hoặc tự kết nối một store); không phải High.

**Sửa nhỏ nhất:** dùng secret riêng theo store (đã có cột) hoặc ràng buộc signed material: lưu `topic`+`shopDomain` vào subscription và verify topic theo shape payload (`payload.admin_graphql_api_owner`/`payload.id` thuộc về store row) trước khi ingest; bắt buộc có `webhookId`+`timestamp`.

---

### 🟠 N14 — SSRF qua `webhookUrl` của cấu hình thông báo

**Vị trí:** `backend/src/domain/settings.ts:2189` (ghi, không validate) → `backend/src/domain/notifications.ts:370-384` (fetch server-side)

**Bằng chứng:**

```ts
if (input.webhookUrl !== undefined) patch.webhookUrl = input.webhookUrl; // không kiểm gì
...
const response = await fetch(config?.webhookUrl ?? "", { method: "POST", ... });
```

Người giữ `settings.webhook.manage` (TECHNICAL scope) đặt `http://169.254.169.254/...` rồi kích hoạt bất kỳ event → backend POST vào đó; **status** và error text được ghi vào `notifications.error_message` (`:412, :426`) và đọc được qua `notifications`/`/status`. `fetch` mặc định follow redirect → 302 vào internal range. Lỗi bị nuốt (`:442-446`) nên đây là scan oracle bán-mù.

**Tác động:** dò dịch vụ nội bộ (metadata cloud, Postgres/Redis/S3 port) từ vị trí container backend, và đẩy payload MES tùy chọn tới host ngoài. Contrast: M7 (lần trước) đã sửa đúng lỗi này cho `shoptifyConnectStore` — còn sót đúng một fetch chưa validate.

**Sửa nhỏ nhất:** validate khi ghi và lần nữa trước fetch: `new URL()`, bắt buộc `https:`, cấm credentials/hash, resolve + chặn private/link-local/loopback (dùng lại `core.ts:125-160` `isLocalOrPrivateHostname`), `redirect: "manual"`.

---

### 🟠 N15 — Token trong query string vẫn tới Sentry (H3 chỉ fix header)

**Vị trí:** `backend/src/lib/sentry.ts:173-201`; `frontend/sentry.client.config.ts:20-79`; luồng reset `backend/src/mail/reset-message.ts:30-33`, `frontend/src/components/auth/reset-password-form.tsx:61-62`, `confirm-email-form.tsx:72-73`

**Bằng chứng:** backend đưa `request.url` **nguyên vẹn** vào breadcrumb + context `request`; `beforeSend` scrub theo **tên key của object** chứ không scrub string `url`/`message`. Client SDK scrub `authorization`/`cookie`/`extra`/`data` nhưng không đụng `event.request.url` hay navigation breadcrumb; trang reset đọc token từ `searchParams` **không** rewrite URL. Comment tại `index.ts:179-181` tự nêu đúng mối đe dọa (“Query strings can carry OAuth codes, HMACs, Shopify ID tokens, or session credentials”) nhưng chỉ áp cho log line.

**Tác động:** token reset/verify-email (một lần, TTL ngắn) rơi vào SaaS bên thứ ba; kết hợp N6 (đổi email chỉ cần session) thì một token lộ cộng với session leak là đủ ATO. Dự án có cấu hình Sentry (org `make-and-change`, project `mes_project`) nên rủi ro là thật, không phải lý thuyết.

**Sửa nhỏ nhất:** trong cả hai `beforeSend` strip query (`event.request.url = origin + pathname`), thêm `beforeBreadcrumb` bỏ data `http`/`navigation`, và `history.replaceState` xóa token trên hai trang public.

---

### 🟡 N16 — Duyệt chính yêu cầu gia hạn deadline của mình (M3 sót)

**Vị trí:** `backend/src/domain/tasks.ts:2263-2300` (`reviewTaskRequest`); request được tạo bởi chính actor (`:1637-1647`)

**Bằng chứng:** bốn đường request khác đã cấm self-approval (M3); `reviewTaskRequest` không so sánh `request.userId` với `actor.id` — một DEPT_HEAD tự nộp gia hạn cho task của mình rồi tự duyệt → `extendedDeadline` di chuyển, `isOverdue` và độ trễ duyệt/KPI được tính lại theo hướng lợi mình.

**Sửa nhỏ nhất:** `if (request.userId === actor.id) throw new DomainError("FORBIDDEN", …)` trước transition (mirror `reviewTaskCompletionRequest`).

---

### 🟡 N17 — AI tools Telegram đọc KPI bỏ qua `authorize`

**Vị trí:** `backend/src/telegram/ai/tools.ts:96-131` vs web `backend/src/graphql/resolvers/performance.ts:90-91, 116-117`

**Bằng chứng:** `listKpiSummary`/`listKpiEvents` gọi thẳng `getPersonalDashboard`/`getKpiScoreEvents` không qua `authorize` — trong khi web chặn cả hai. `getKpiScoreEvents` tự áp scope theo **role hiện có** (`kpi.ts:181-196`: HR_MANAGER → ALL), nên khi admin thu hồi `performance.kpi.view_personal` (role edit hoặc DENY cá nhân), web trả FORBIDDEN nhưng `/ask "ai mất nhiều điểm nhất tháng này"` vẫn trả dữ liệu công ty.

**Sửa nhỏ nhất:** thêm hai dòng `authorize(ctx, "personalKpiDashboard")` / `authorize(ctx, "kpiScoreEvents")` vào đầu `execute`, và thêm test assert mọi tool đều qua `authorize`.

---

### 🟡 N18 — Pre-guard `/link` `/login` `/logout` chạy trong group chat

**Vị trí:** `backend/src/telegram/bot.ts:75-80` (thứ tự đăng ký), `commands/login.ts:84-102, 140-183`, `commands/logout.ts:19-31`, `telegram/sender.ts:80-108`

**Bằng chứng:** `registerLoginCommands` được mount **trước** `authMiddleware`; ba lệnh này lấy `ctx.chat.id` bất kể loại chat. `/link` trong group → `telegram_links.telegram_chat_id` = id group → từ đó mọi push riêng (task, nghỉ phép, violation, Shopify order cho quản lý) đổ vào group qua `deliverTelegramPush` (không re-check `chat.type`). `/logout` trong group còn trả lời kèm `fullName` + `userCode` của người link.

**Điều kiện:** cần một hành động nhầm lẫn của user (dán code/prefix lệnh vào group). Nhưng hậu quả là dữ liệu HR/tài chính/commerce rò rỉ liên tục cho tới khi link bị tạo lại.

**Sửa nhỏ nhất:** đầu ba handler thêm đúng nhánh `if (ctx.chat?.type !== "private") { reply(guard.privateChatOnly); return; }`; tại thời điểm link lưu `chatType`/assert `chatId === telegramUserId`; `deliverTelegramPush` bỏ qua link có chat không phải private.

---

### 🟡 N19 — CSV formula injection còn ở 2 writer (L3 sót)

**Vị trí:** `backend/src/domain/shoptify/exports.ts:446-455`; `backend/src/graphql/resolvers/audit-log.ts:144-148` (exceljs raw); chuẩn tốt đã có ở `backend/src/reports/exports.ts:604-625` (`neutralizeFormula`)

**Bằng chứng:** writer của shoptify chỉ quote `",\n`; exceljs `csv.writeBuffer` pass-through (đối chiếu `node_modules/exceljs/lib/csv/csv.js:118-165`). Dữ liệu shopper (tên/email) và **User-Agent** (`domain/audit.ts:45` lưu raw) là input kẻ tấn công kiểm soát → công thức DDE chạy trên workstation TECH_LEAD/SUPER_ADMIN khi mở file (Excel hiện đại có cảnh báo → Low).

**Sửa nhỏ nhất:** export `neutralizeFormula`/`toCsv` từ `reports/exports.ts`, xóa 2 writer riêng, route shoptify + audit-log CSV qua đó (hoặc sanitize `userAgent` khi ghi).

---

### 🟡 N20 — Blob session Telegram gửi với `targetOrigin: "*"`

**Vị trí:** `frontend/src/lib/telegram/session-bridge.ts:67-75`

**Bằng chứng:** `frame.contentWindow.postMessage({ type, slot, blob, origin }, "*")` — blob là **auth key Telegram đã giải mã** (lưu ciphertext trên backend). `"*"` nghĩa là *document đang chiếm frame*, không phải origin cấu hình; frame tự điều hướng hoặc `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` đặt sai là credential rơi ra ngoài. (Ngược lại `theme-sync.ts:34` gửi tới `window.location.origin` — origin của MES — nên message sang frame cross-origin bị rơi: cùng một class lỗi origin-handling, hai hướng.)

**Sửa nhỏ nhất:** truyền `TELEGRAM_WEB_ORIGIN` làm `targetOrigin` cho session message; `theme-sync` dùng `new URL(TELEGRAM_WEB_ORIGIN).origin`.

---

### 🟡 N21 — Download attachment ticket vi phạm bỏ qua invariant DRAFT

**Vị trí:** `backend/src/files/attachments.ts:830-846` vs đường đọc `backend/src/domain/violations.ts:319-327`

**Bằng chứng:** `mayDownload` cho `VIOLATION_TICKET` chỉ áp scope (DEPARTMENT_ONLY xem `issuedBy`), **không** check `state === "DRAFT"`; đường đọc ticket thì cấm rõ “draft riêng tư của issuer”. Upload (`attachments.ts:464-498`) cũng thiếu check tương tự.

**Tác động:** một user cùng role nghiệp vụ có storage key đọc được bản nháp phạt của đồng nghiệp mà đường đọc cố tình giấu (key chỉ được trả cho issuer → Low).

**Sửa nhỏ nhất:** select thêm `state` và `return false` khi `ticket.state === "DRAFT" && ticket.issuedBy !== viewer.id` (cả `mayDownload` lẫn `requireViewerAndViolationTicket`).

---

### 🟡 N22 — Secret Telegram lưu plaintext khi thiếu key (L5 sót)

**Vị trí:** `backend/src/domain/settings.ts:2285-2296` (`encryptMaybe`), `:2185` (legacy `botToken`), `:2327-2334` (`requireTelegramEncryptionKey` **exported nhưng không ai gọi**), `backend/src/telegram/settings.ts:95-102`

**Bằng chứng:**

```ts
function encryptMaybe(ctx, value) {
  ...
  if (!key) return value;   // ← lặng lẽ lưu plaintext
```

`docs/DEPLOYMENT.md:148` ghi “required before any Telegram bot secret is stored” nhưng code không bắt buộc: deploy thiếu `TELEGRAM_ENCRYPTION_KEY` (trong `.env.example` đang rỗng) vẫn lưu `botToken`/`aiApiKey`/`aiBotToken` dạng TEXT, và bảng legacy `telegram_webhook_config.bot_token` **luôn** plaintext (nguồn token còn sống ở `telegram/settings.ts:95-102`).

**Sửa nhỏ nhất:** gọi `requireTelegramEncryptionKey(ctx.config)` đầu `saveTelegramBotSettings`/`updateTelegramWebhookConfig` (từ chối ghi thay vì suy giảm); mã hóa cả `patch.botToken`; bỏ fallback `webhook?.botToken`.

---

### 🟡 N23 — `rbacPeople`/`users`/`notifications` không qua `clampPageArgs` (L1 sót)

**Vị trí:** `backend/src/graphql/resolvers/settings.ts:110-137, 180-191` (`limit = args.limit ?? 20`), domain `settings.ts:1104, :128, :262`

**Bằng chứng:** module tuyên bố kiểm soát chi phí qua page-size caps (`graphql/index.ts:72-74`) nhưng 4 resolver list này không clamp; `rbacPeople(limit: 1e9)` quét toàn bộ user + 2 truy vấn `inArray` theo sau. Admin-only nên tác động là self-DoS/log flooding, không phải lộ dữ liệu chéo tenant.

**Sửa nhỏ nhất:** `const { offset, limit } = clampPageArgs(args)` cho cả 4 (kèm N30 đổi đúng tên op).

---

### 🟡 N24 — MCP `confirm` suy ra được từ tham số (I4 chưa thật sự fix)

**Vị trí:** `mcp/src/tools.ts:148-171, 185-204`

**Bằng chứng:** `expected = \`claim:${args.id}\`` — giá trị “xác nhận” được sinh từ chính tham số model đã có; một agent bị prompt injection (title bug report là text kẻ tấn công kiểm soát, quay lại qua `list_open_bug_reports`) tự mời được chính mình claim/resolve. Mô tả tool tuyên bố đây là “human approval” nhưng không có kênh ngoài model.

**Sửa nhỏ nhất:** server-side nonce do tool `prepare_*` cấp và **echo cho con người** qua kênh ngoài model; hoặc bỏ pretense — dựa hoàn toàn vào permission `review.claim`/`review.resolve` của API + audit entry ghi rõ agent.

---

### 🟡 N25 — Lỗi gửi mail reset trả nguyên văn cho caller ẩn danh

**Vị trí:** `backend/src/auth/index.ts:636-643`; nguồn `mail/sender.ts:146-163` (scrub chỉ password trong `MES_SMTP_URL`)

**Bằng chứng:**

```ts
throw new DomainError("INTERNAL",
  `The reset message could not be delivered: ${store.outcome.errorMessage}`, ...)
```

Nodemailer text kiểu `connect ECONNREFUSED 172.20.0.4:1025` / `getaddrinfo ENOTFOUND smtp.internal` đi thẳng tới client không đăng nhập; đồng thời là existence oracle trong trạng thái mail lỗi (địa chỉ lạ → neutral `true`, địa chỉ có → `INTERNAL` chi tiết).

**Sửa nhỏ nhất:** trả `INTERNAL` generic + `notificationId` để correlate; giữ `errorMessage` trong notification row/log.

---

### 🟡 N26 — Security headers chỉ phủ 1/3 đường deploy; CSP neutral (L4 sót)

**Vị trí:** `docker/Caddyfile:20-26` (site có tên), `:67-72` (site `:80` fallback trống), `frontend/next.config.ts:22-41` (không có `headers()`)

**Bằng chứng:** chạy `bun run dev`/`next start` trực tiếp, hoặc bring-up không đặt `MES_PUBLIC_DOMAIN`, được app **không có** CSP/XFO/nosniff. Site có tên thì CSP vẫn cho `script-src 'unsafe-inline' 'unsafe-eval'` và `img-src https:` — không chặn handler tiêm vào, còn exfil qua img/connect thì mở. Hiện chưa có sink standalone (mục “đã kiểm, sạch” bên dưới), nên đây là phòng thủ depth — nhưng N12 cho thấy surface client đang mở rộng.

**Sửa nhỏ nhất:** chuyển block headers vào `next.config.ts` `headers()` để mọi đường kế thừa (hoặc thêm vào site `:80`); CSP: nonce thay `unsafe-inline`, thêm `object-src 'none'; base-uri 'none'; form-action 'self'`.

---

### 🟡 N27 — Next proxy parse body không giới hạn trước auth

**Vị trí:** `frontend/src/app/api/mes/files/route.ts:50-55`, `graphql/route.ts:21-25`, `session/route.ts:51-54`

**Bằng chứng:** `await request.formData()` / `request.json()` chạy trước mọi kiểm tra auth/size; không có `middleware.ts`, không có cap trong `next.config.ts`, Caddy không có `request_body { max_size }`. Lưu ý làm giảm mức: backend Bun mặc định cap `maxRequestBodySize` 128MB — nhưng hop **frontend** (Node runtime) không có cap mặc định, và việc parse vẫn xảy ra **trước** auth.

**Tác động:** client chưa xác thực ép web tier buffer body lớn → memory pressure trên frontend container. *Needs-validation* với cấu hình deploy thực (Caddy/CDN có thể có cap riêng).

**Sửa nhỏ nhất:** `files/route.ts` trả 413/401 theo `content-length` trước `formData()`; cap JSON ~1MB cho 2 route JSON; thêm `request_body { max_size 50MB }` vào Caddy.

---

### 🟡 N28 — XLSX import chỉ cap kích thước nén → zip bomb trong tiến trình API

**Vị trí:** `backend/src/reports/schedule.ts:97` (`MAX_IMPORT_BYTES = 2 MB` — áp cho bytes **nén**), `:191-243` (`workbook.xlsx.load` in-process)

**Bằng chứng:** cap so trên `bytes.byteLength` của file upload; exceljs unzip toàn bộ entry + parse mọi sheet không có giới hạn expanded-size/row. Một XLSX ~1.5MB với `sharedStrings.xml` lặp lại có thể phình >1GB RSS. **XXE: không có lỗi** — exceljs dùng sax-js không resolve entity. *Needs-validation*: chưa đo bộ nhớ thật; tác động phụ thuộc memory limit của tiến trình Bun.

**Sửa nhỏ nhất:** sau `decode`, đọc central directory và từ chối archive có tổng uncompressed > ~50MB (hoặc cap `sheet.rowCount`), chạy load trong worker có heap limit.

---

### ⚪ N29 — Login bằng `userCode` vẫn chết (I3 sót)

**Vị trí:** `backend/src/graphql/schema.ts:186-189` (`LoginInput` email-only) vs `frontend/src/app/api/mes/session/route.ts:80-82` (gửi `{userCode}`); `resolveSignInEmail` (`auth/index.ts:415`) không còn caller

**Bằng chứng/tác động:** đăng nhập bằng mã nhân viên luôn fail validation ở schema; không phải vi phạm an ninh nhưng là contract chết mà frontend vẫn rao là hỗ trợ.

---

### ⚪ N30 — `updateUserPermissions` authorize nhầm tên op

**Vị trí:** `backend/src/graphql/resolvers/settings.ts:352` — dùng `"updateRolePermissions"` thay vì `"updateUserPermissions"`. Hai op cùng một permission hôm nay nên không khai thác được, nhưng policy entry của `updateUserPermissions` thành dead code; khi một policy tách ra sau này, rule sai sẽ áp âm thầm.

---

### ⚪ N31 — `shoptifyConnectStore` đọc lại bằng domain thô

**Vị trí:** `backend/src/graphql/resolvers/shoptify.ts:235-238` — sau khi connect thành công (lưu normalized), bước read-back dùng raw input; mixed-case → `INTERNAL` dù connect đã xong. Cosmetic.

---

### ⚪ N32 — Hardening còn mở

- Media/audio extensions không có magic-byte entry (`attachments.ts:166-207`); không khai thác được vì `isInlineSafe` không chứa type kích hoạt nội dung — hardening thôi.
- `BETTER_AUTH_SECRET` chỉ kiểm độ dài + placeholder (`config.ts:456-471`); `"a"×32` vẫn qua (không attacker-reachable).
- Schema vẫn khai `viewer.session.token: String!` (`schema.ts:172`) trong khi resolver không trả — query đó giờ là lỗi contract, không phải leak.

---

## 4. Các vùng đã kiểm tra — sạch (không có lỗi)

- **Session resolution/rotation** (`auth/index.ts:370-396`): bearer → DB → `expiresAt` → `loadViewer`, re-check `deletedAt`/`isActive` mỗi request; token unique-indexed; logout/thay mật khẩu thu hồi đúng phiên.
- **Mail token**: `deliverMail` chỉ lưu `subject`/`from` vào `notifications.payload` — token không bao giờ rơi vào row user đọc được; link reset build từ `config.webOrigin`, không từ `Host` (chống host-header poisoning); HTML mail escape đủ.
- **Telegram link codes**: ~39.6 bit, hashed, single-use, TTL, thất bại indistinguishable — không brute-force được.
- **GraphQL error masking** (`graphql/errors.ts:86-121`), **log redaction** (`logging/logger.ts`), **CORS** single-origin — sạch.
- **File route**: storage key chỉ được dùng sau khi match chính xác `attachments.url`; không presigned URL; filename sanitize; `?download=1` luôn `attachment`; double-decode còn lại vô hại vì filename không thể chứa `%`.
- **Upload TOCTOU**: validate + write dùng cùng in-memory `File`.
- **Next client boundary**: chỉ 2 `dangerouslySetInnerHTML` đều từ compile-time constants; không `eval`/`innerHTML`; không open redirect (`signin` hard-code `/`); Shopify outcome params được allowlist/regex; cookie `httpOnly, sameSite=lax`; client Sentry scrub đúng headers/data (chỉ còn N15 phần URL).
- **Shopify OAuth**: HMAC+state+TTL+single-use trước token exchange; redirect về `config.webOrigin` cố định; token AES-256-GCM, không lộ qua shapes/audit.
- **Notification fan-out**: không client input tới `recipient`; push filter theo userId.
- **MCP**: stdio only, không authority riêng, mọi call mang bearer của chính nó.
- **Department layer deny-override**: personal DENY xóa grant cùng code, thứ tự roles → department → personal đúng như thiết kế; `updateDepartmentPermissions` có guard self-lockout cho chính department của actor.

---

## 5. Cần xác minh thêm (needs-validation)

| Mục | Thông tin còn thiếu | Cách xác minh an toàn |
|---|---|---|
| N6 | `POST /api/auth/change-email` thật sự nhận yêu cầu với bearer (chỉ đối chiếu source better-auth 1.7.10) | curl loopback với session test account, kiểm tra email xác minh được gửi tới địa chỉ mới |
| N13 | Khả năng thu được một cặp signed body | Kiểm pipeline log/webhook forwarding của chính hệ thống; không probe store thật |
| N15 | Dự án đang bật Sentry DSN ở môi trường chạy | Kiểm biến môi trường + Sentry dashboard `mes_project` sau khi trigger một lỗi có URL chứa token dummy |
| N27 | Cấu hình cap body ở Caddy/CDN thực tế | Xem `.env.*`/CDN config của deployment |
| N28 | Bộ nhớ thật khi load XLSX bomb | Fixture 2MB trong môi trường sandbox, đo RSS trước/sau |

---

## 6. Ưu tiên sửa (đề xuất)

**P0 — tuần này (leo thang + luồng chết):**
1. N1/N2: nối throttle thật (IP từ `server.requestIP`, trustedProxies, normalize identity, fix re-lock) — cả web lẫn Telegram; đưa `tsc --noEmit` vào CI để 5 lỗi hiện hữu không lặp lại.
2. N3/N4: `assertMayGrantRoles` dùng chung cho `createUser`/`updateUser`/`updateUserPermissions` + guard admin cuối.
3. N5: `ctx.session?.ipAddress ?? null` (hoặc `ctx.request.ipAddress`) — 2 dòng, khôi phục ngay luồng reset.

**P1 — sprint này:**
4. N7 (revoke sessions khi reset), N8 (throttle cho requestEmailChange), N6 (path allowlist `/api/auth/*`).
5. N9 (guard adoption — mirror `assertOwnedPendingImages`), N11 (guard admin cuối trên **target**), N10 (department scope + scoped lists + cấm admin codes cho department).
6. N12 (origin check bridge), N13 (ràng buộc topic/shop-domain vào HMAC), N14 (validate webhookUrl), N15 (strip query trong Sentry).

**P2 — hardening:** N16–N28, N30–N32.

---

## 7. Ghi chú phương pháp

- Không chạy test khai thác, không gửi request tới bất kỳ dịch vụ nào; toàn bộ bằng chứng là trích dẫn source kèm dòng, các khẳng định hành vi thư viện (better-auth 1.7.10, exceljs, Elysia) đã đối chiếu với source cài đặt trong `node_modules`.
- Các phát hiện ở phần RBAC department (N10, N23, N30) mô tả **working tree chưa commit** (`93bf61a` + diff RBAC); nếu change đó được điều chỉnh trước khi merge, nên gắn các sửa này vào cùng change.
- Danh sách “đã kiểm, sạch” không thay thế phạm vi: một lượt review không khép kín mọi đường dữ liệu; lần sau nên ưu tiên diff-based hunting trên các module thay đổi kể từ commit này.

---

## 8. Ánh xạ vá (change `fix-security-audit-2026-12`, 2026-12-15)

| Mục | Task | Cách vá chính | Kiểm chứng |
|---|---|---|---|
| N1 | 1.2–1.4 | `server.requestIP` + `MES_TRUSTED_PROXIES`; normalize throttle identity; re-lock sau khi hết lock | auth/throttle tests |
| N2 | 1.5, 2.2 | Throttle Telegram `/login` theo chat; revoke telegram links khi reset | telegram login tests |
| N3, N4 | 3.1 | `assertMayGrantRoles` dùng chung create/update/updatePermissions | settings tests |
| N5 | 2.1 | `ctx.request.ipAddress` thay `ctx.session.ipAddress` | auth tests (anonymous reset) |
| N6 | 2.3 | Chặn `POST /api/auth/change-email` tại catch-all | auth tests + HTTP check |
| N7 | 2.2 | `revokeSessionsOnPasswordReset` + xoá sessions tại `setUserPassword` | auth tests |
| N8 | 1.4 | Throttle `requestEmailChange` theo viewer email + IP | email-change tests |
| N9 | 5.1 | `adoptAttachments` atomic, chỉ owner thật/`PENDING` của viewer | tasks/planning tests |
| N10 | 4.1, 4.2 | Trần `DEPARTMENT_ONLY` trong `resolveScope`; chặn admin codes cho department; chặn self-move | rbac tests |
| N11 | 3.2 | Guard admin-cuối theo target (deactivate/updateUser/updateUserPermissions) | settings tests |
| N12 | 8.3 | Bind session-bridge 2 chiều theo origin cấu hình, fail-closed | session-bridge tests |
| N13 | 7.1 | Bắt buộc webhook-id/event-time; dedup sau HMAC; ràng buộc shop claim/topic | webhooks tests |
| N14 | 7.2 | Validate `webhookUrl` strict/literal/permissive khi save + trước fetch; `redirect:"manual"` | notifications tests |
| N15 | 2.5 | Strip query/hash khỏi URL ở Sentry (backend+frontend); `replaceState` trang reset/confirm | sentry tests |
| N16 | 3.3 | Chặn self-review extension + completion request | tasks tests |
| N17 | 4.3 | `authorize` cho Telegram AI tools KPI/attendance/leave | bot/chain tests |
| N18 | 8.1 | Private-chat guard `/link` `/login` `/logout`/`signOut`; push skip group links | telegram tests |
| N19 | 6.1 | `neutralizeFormula` dùng chung cho shoptify CSV + audit-log workbook | exports tests |
| N20 | 8.3 | Theme-sync dùng Telegram origin cấu hình | theme-sync tests |
| N21 | 5.2 | `mayDownload` chặn ticket `DRAFT` trừ issuer | attachments tests |
| N22 | 8.2 | `encryptMaybe` fail-closed; mã hoá `botToken`; migration legacy; sửa bug `concatBytes` | telegram tests |
| N23 | 4.2 | `clampPageArgs` + audience scope cho rbacPeople/rbacDepartments/systemAuditLogs/users/notifications | page-size tests |
| N24 | 9.1 | MCP confirm = accidental-call guard; dựa vào permission + audit của API | mcp tools tests |
| N25 | 2.4 | Lỗi gửi mail generic (reset + email-change), chi tiết chỉ ở delivery record | auth tests |
| N26 | 9.2, 9.3 | Headers mọi serving path (`next.config headers()` + mọi Caddy site gồm `:80`); CSP tĩnh — nonce đã thử và verify hỏng hydration trên PPR shells, ghi lệch trong design/spec | build + Chromium trực tiếp |
| N27 | 6.3, 9.3 | Body cap 413 trước parse: files 26MB, graphql 4MB, session 16KB; Caddy `request_body 130MB` | body-limits tests |
| N28 | 6.2 | Bound ZIP central-directory (decompressed ≤20MB, entries ≤2000) + row cap 10.000 trước `exceljs load` | schedule tests |
| N29 | 2.6 | `LoginInput { email, userCode }` exactly-one; unknown code = lỗi như sai mật khẩu | auth/schema tests |
| N30 | 3.4 | Op đúng tên `updateUserPermissions` | authorization tests |
| N31 | 7.3 | Read-back store theo `id` | shoptify tests |
| N32 | 5.3, 5.4, 9.4 | Magic bytes media/audio; schema token đã khớp resolver; reject secret lặp pattern ở production | attachments/config tests |

Mục còn *needs-validation* khi deploy thật: hành vi Caddy/CDN thực tế quanh body cap (N27) và DSN Sentry ở môi trường chạy (N15) — đã ghi ở bảng mục 5, không coi là đã xác nhận trên production.
