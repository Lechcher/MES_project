# Báo cáo retest sau vá + hunt bổ sung — MES Prototype (lượt 3)

- **Ngày giờ tạo file:** 2026-12-15 21:22 (+07)
- **Đối tượng kiểm chứng:** toàn bộ 32 mục N1–N32 trong [`2026-12-15_1202-security-audit.md`](./2026-12-15_1202-security-audit.md) (mục 8), change `fix-security-audit-2026-12` (45/45 task, working tree trên `93bf61a`, chưa commit)
- **Chế độ:** WAPT / grey-box (fixture accounts từ seed của repo, không nhập credential ngoài; mọi token/cookie đều redact, không ghi vào báo cáo này)
- **Phạm vi (scope):** chỉ `http://localhost:3000` (frontend) và `http://localhost:3001` (backend) trên máy dev này. Không host nào khác được chạm.
- **Phương pháp:**
  1. Đối chiếu code hiện tại cho từng mục N1–N32 (grep/read trực tiếp, trích dẫn vị trí).
  2. Hunt live bằng **Burp MCP** (`send_http1_request`): auth preflight, introspection, login (email/userCode/cả hai), throttle, password-reset ẩn danh, change-email trực tiếp, Shopify webhook, files chưa xác thực, leo quyền bằng HR_MANAGER và EMPLOYEE.
  3. Kiểm tra body-cap bằng HTTP client thô (Content-Length khai báo lớn) trên 3 route proxy của frontend.
  4. Mỗi ứng viên finding mới đều qua 7-Question Gate (`triage-validation`) trước khi ghi nhận.
- **404-baseline (đối chứng soft-404):**
  - `:3000/zzz-nope-12345` → 404, 16133 bytes; `:3000/qqq-other-98765` → 404, 16134 bytes (trang 404 thật của Next, không phải soft-404 200).
  - `:3001/zzz-nope-12345` và `:3001/qqq-other-98765` → 404, 9 bytes, hash giống hệt nhau (control ổn định).

## 0. Kết luận nhanh

1. **32/32 mục N1–N32 đều đã được vá trong code** và không phát hiện regression nào ở các đường đã probe trực tiếp. Mức xác minh từng mục phân biệt rõ **live** (đã bắn request thật qua Burp ở lượt này) với **code + test của lượt kiểm chứng trước** (backend 1284 pass / Chromium e2e 154 passed).
2. **Không có lỗ hổng mới nào đạt ngưỡng finding có thể gửi được** (qua 7-Question Gate). Các quan sát mới đều dừng ở mức Info/hardening nội bộ (chi tiết mục 3).
3. Ba mục vẫn mang ngoại lệ/needs-validation đã biết từ trước, không thay đổi ở lượt này: CSP tĩnh dùng `'unsafe-inline'` ở production (N26, nonce đã thử và phá hydration trên PPR shells — đã ghi trong design/spec), body-cap chỉ chặn theo `content-length` khai báo (chunked không chặn trước parse ở tầng proxy, N27), và các điểm cần xác minh trên môi trường deploy thật (introspection/CSP ở production build, Caddy body-cap, Sentry DSN).

---

## 1. Đối chiếu N1–N32

| Mục | Kết luận | Bằng chứng chính |
|---|---|---|
| N1 | ✅ ĐÃ FIX (live) | IP từ `server.requestIP` + `MES_TRUSTED_PROXIES` (`index.ts:242-244`, `resolveClientIp`); resolver truyền `ctx.request.ipAddress` (`resolvers/auth.ts:127,189,219,241`). Live: identity giả sai mật khẩu lần 1–5 → `UNAUTHENTICATED`, lần 6–7 → `RATE_LIMITED` "Too many failed attempts." |
| N2 | ✅ ĐÃ FIX (code+unit) | Telegram `/login` bọc `checkThrottle/recordFailure/recordSuccess` identity theo chat (`telegram/commands/login.ts:189-201`); reset thu hồi `telegram_links` (`auth/index.ts:1048`). Không probe live được qua Telegram ở lượt này. |
| N3 | ✅ ĐÃ FIX (live) | `assertMayGrantRoles` gọi ở cả create/update/updatePermissions (`settings.ts:311,571,692,1827`). Live: HR_MANAGER gọi `createUser(roleCodes:[SUPER_ADMIN])` → `FORBIDDEN` "Only a super administrator can grant SUPER_ADMIN or TECH_LEAD."; xác minh lại bằng query của SUPER_ADMIN: **không có user `hunt-hr-escalation@mes.local` nào được tạo** (`nodes: []`). |
| N4 | ✅ ĐÃ FIX (live + code) | Live: HR tự gọi `updateUserPermissions(roleCodes:["SUPER_ADMIN"])` → `FORBIDDEN` tại authorize (`settings.rbac.manage`). Đường TECH_LEAD có quyền rbac được chặn bởi chính `assertMayGrantRoles` + cấm tự đổi role (unit tests của lượt trước). |
| N5 | ✅ ĐÃ FIX (live) | Resolver dùng `ctx.request.ipAddress ?? undefined`, không còn dereference `ctx.session`. Live: `requestPasswordReset` ẩn danh với email lạ và email thật đều trả `{"requestPasswordReset":true}` — không crash, không phân biệt được tồn tại. |
| N6 | ✅ ĐÃ FIX (live) | Catch-all `/api/auth/*` trả 404 cho `POST /api/auth/change-email` (`index.ts:399-404`). Live: gọi trực tiếp backend :3001 cả khi có bearer hợp lệ lẫn không có đều → `404 {"error":"Not found."}`, email không đổi. |
| N7 | ✅ ĐÃ FIX (code+unit) | `revokeSessionsOnPasswordReset: true` (`auth/index.ts:108`); `setUserPassword` xoá `session` + `telegramLinks` của target (`:1048`). Chưa probe live (tránh reset mật khẩu tài khoản thật). |
| N8 | ✅ ĐÃ FIX (code+unit) | `requestEmailChange` thêm tham số IP + throttle trước `verifyPassword`, generic hoá lỗi. Không bắn live (tránh khoá tài khoản fixture). |
| N9 | ✅ ĐÃ FIX (code+unit) | `assertAdoptableAttachments`/`adoptAttachments` atomic: chỉ `PENDING` của viewer hoặc đã thuộc đúng target (`tasks.ts:752-811`); frontend `AttachmentField` upload `pending=true`. |
| N10 | ✅ ĐÃ FIX (code+unit, live một phần) | Department grant trần `DEPARTMENT_ONLY` trong `resolveScope` (`access.ts:1533`); các list đọc đã truyền `scopedDepartmentId/scopedUserId` (`resolvers/settings.ts:134-223`). Live: EMPLOYEE gọi `users`/`rbacPeople` → `FORBIDDEN` đúng permission. |
| N11 | ✅ ĐÃ FIX (code+unit) | Guard admin-cuối đánh giá trên **target** (`targetHoldsRole`, `settings.ts:357-373,812-813`), áp cho cả deactivate lẫn demotion. |
| N12 | ✅ ĐÃ FIX (code+unit) | Session bridge kiểm `event.origin === expectedOrigin` (fail-closed khi chưa cấu hình) + gắn frame window (`session-bridge.ts:238-239`). Đường client-side, không probe live bằng Burp được. |
| N13 | ✅ ĐÃ FIX (live một phần) | Bắt buộc `webhookId` + `timestamp` tươi (5 phút), dedup **sau** HMAC, ràng buộc claim `myshopify_domain` trong body đã ký với shop-domain định tuyến, `app/uninstalled` bắt buộc có claim (`webhooks.ts:185-264`). Live: thiếu replay headers → `400 malformed`; HMAC sai → `401 invalid-signature`. Chưa có store thật để bắn sự kiện hợp lệ/đổi topic (giữ nguyên từ needs-validation cũ). |
| N14 | ✅ ĐÃ FIX (code+unit) | Validate `webhookUrl` khi save và trước fetch (chặn private/loopback/link-local qua `isLocalOrPrivateHostname`, `redirect:"manual"` — `notifications.ts:57,454`). Lưu ý thiết kế: ngoài production dùng nhánh permissive để không phá local receiver/test. |
| N15 | ✅ ĐÃ FIX (code+unit) | `stripUrlQuery` áp ở breadcrumb/context/`beforeSend`/`sentryOnError` (backend) và client config; hai trang reset/confirm gọi `history.replaceState` xoá token khỏi URL. Chưa xác minh DSN ở môi trường chạy (needs-validation cũ giữ nguyên). |
| N16 | ✅ ĐÃ FIX (code+unit) | `reviewTaskRequest` chặn tự duyệt bằng `FORBIDDEN` trước transition; completion-request cũng đã có guard tương ứng (đã sửa `requestedBy` → `requestedBy` đúng tên cột ở lượt trước). |
| N17 | ✅ ĐÃ FIX (code+unit) | Mọi Telegram AI tool đọc dữ liệu nghiệp vụ đều `authorize` đầu hàm (`telegram/ai/tools.ts:55-191`, gồm `personalKpiDashboard`, `kpiScoreEvents`). |
| N18 | ✅ ĐÃ FIX (code+unit) | `/login`, `/logout` (và các lệnh liên quan) từ chối non-private chat trước mọi thay đổi link (`login.ts:57-58`, `logout.ts:21-22`); push bỏ qua link group. |
| N19 | ✅ ĐÃ FIX (code+unit) | Shoptify export dùng `toCsv` từ `reports/exports.ts` (`shoptify/exports.ts:29,403`); audit-log resolver dùng `neutralizeFormula` (`resolvers/audit-log.ts:23,77`). |
| N20 | ✅ ĐÃ FIX (code+unit) | Gửi session blob với `targetOrigin = telegramWebOrigin()`; theme-sync cũng dùng origin cấu hình đó, không còn `"*"` (`theme-sync.ts`, `session-bridge.ts:90-100`). |
| N21 | ✅ ĐÃ FIX (code+unit) | `mayDownload` và đường upload đều chặn ticket `DRAFT` trừ issuer (`attachments.ts:569,934`). |
| N22 | ✅ ĐÃ FIX (code+unit) | `encryptMaybe` fail-closed: thiếu key thì gọi `requireTelegramEncryptionKey` (throw) thay vì lưu plaintext (`settings.ts:2439-2451`); `botToken` legacy được mã hoá (`:2320-2346`). |
| N23 | ✅ ĐÃ FIX (code, live một phần) | `clampPageArgs` áp cho `users`/`rbacPeople`/`rbacDepartments`/systemAuditLogs/notifications (`resolvers/settings.ts:128-272`), trần `MAX_PAGE_SIZE = 1000`. Live: SUPER_ADMIN gọi `rbacPeople(limit:1000000000)` không lỗi (DB dev hiện < 1000 user nên cap không phân biệt được bằng live — bằng chứng chính là code + page-size tests). |
| N24 | ✅ ĐÃ FIX (code+docs) | Mô tả tool MCP ghi rõ `confirm` chỉ là accidental-call guard, không phải human approval; quyền thật nằm ở API + audit (`mcp/src/tools.ts:148-180`). |
| N25 | ✅ ĐÃ FIX (live) | Lỗi gửi mail trả generic kèm `notificationId` để correlate, chi tiết SMTP chỉ ở delivery record (`auth/index.ts:673,839`). Live: reset ẩn danh không lộ hostname/port/lỗi vận chuyển nào, unknown/known giống hệt nhau. |
| N26 | ✅ ĐÃ FIX với ngoại lệ đã document (live ở dev) | Headers có mặt trên response trực tiếp của frontend (không cần Caddy): CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` (`next.config.ts` `headers()`); mọi Caddy site gồm `:80` fallback đều có header set. **Ngoại lệ giữ nguyên:** CSP tĩnh `script-src 'self' 'unsafe-inline'` ở production (nonce đã thử thật và làm hỏng hydration trên PPR shells, đã ghi trong design + spec `frontend/browser-security`); `'unsafe-eval'` chỉ ở development. Chưa kiểm chứng trên production build — needs-validation. |
| N27 | ✅ ĐÃ FIX với caveat đã document (live) | Live: GraphQL 5MB → `413`; session 20KB → `413`; files khai báo `Content-Length: 600MB` → `413` ngay cả khi thân mới gửi một phần. Caveat giữ nguyên: request chunked không `content-length` không chặn trước parse ở tầng proxy (vẫn chịu per-file limit của backend); cap tổng files ở proxy ≈ 501MB (20 file × 25MB cấu hình mặc định), bị chặn sớm hơn bởi `request_body 130MB` ở Caddy khi đi qua đường deploy chuẩn. |
| N28 | ✅ ĐÃ FIX (code+unit) | `assertXlsxWithinBounds` đọc central directory (ZIP64-aware): tổng decompressed ≤ 20MB, entries ≤ 2000, trước `exceljs load`; row cap 10.000 (`reports/schedule.ts:105-339`). |
| N29 | ✅ ĐÃ FIX (live) | `LoginInput { email, userCode, password }` exactly-one. Live: login bằng `userCode` thành công; gửi cả email+userCode → `VALIDATION_FAILED` "Provide exactly one of email or userCode." |
| N30 | ✅ ĐÃ FIX (code) | Resolver authorize đúng tên op `updateUserPermissions` (`resolvers/settings.ts:363`). |
| N31 | ✅ ĐÃ FIX (code) | Read-back store theo `id` do connect trả về, không dùng domain thô (`resolvers/shoptify.ts:230-250`). |
| N32 | ✅ ĐÃ FIX (live một phần) | Media/audio có magic-bytes (`MEDIA_MAGIC_SIGNATURES`); secret production bị chặn pattern lặp/thiếu entropy (`config.ts:417-492`); schema đổi sang `ViewerSession` không token. Live: login trả `viewer.session` chỉ có `id` (không token), và query `viewer{session{token}}` → `VALIDATION_FAILED` "Cannot query field \"token\" on type \"ViewerSession\"". |

---

## 2. Nhật ký probe Burp MCP (tóm tắt, đã redact)

| # | Probe | Kết quả | Đối chiếu |
|---|---|---|---|
| A | Introspection `__schema` không xác thực qua FE proxy | `200` + schema (dev) | Gate production từ chối `__schema`/`__type` trong code (`graphql/index.ts:45-67`) — xem quan sát I-1 |
| B | Login SUPER_ADMIN bằng email | Thành công; `viewer.session` không chứa token | N32/5.4 |
| C | `viewer` bằng Bearer trực tiếp backend :3001 | Thành công | (Bearer qua FE proxy bị route bỏ qua — fail-closed, xem phụ lục retract) |
| D | Query `viewer.session.token` | `VALIDATION_FAILED` | N32 |
| E | `viewer`/`users` không xác thực | `viewer: null`; `users` thuộc đường đã xác thực ở lượt sau → FORBIDDEN với EMPLOYEE | authz |
| F | Login bằng userCode; login cả hai định danh | Thành công; `VALIDATION_FAILED` exactly-one | N29 |
| G | 7 lần sai mật khẩu với identity không tồn tại | Lần 1–5 `UNAUTHENTICATED`, lần 6–7 `RATE_LIMITED` | N1 |
| H | `requestPasswordReset` ẩn danh (email lạ + email thật) | Cả hai `true`, không lộ chi tiết SMTP | N5, N25 |
| I | `POST /api/auth/change-email` trực tiếp :3001 (có/không bearer) | `404` cả hai | N6 |
| J | Shopify webhook: thiếu replay headers / HMAC sai | `400 malformed` / `401 invalid-signature` | N13 |
| K | `GET /api/mes/files/<key-bogus>` chưa xác thực | `404` | không lộ tồn tại file |
| L | HR_MANAGER `createUser(SUPER_ADMIN)` | `FORBIDDEN` + không tạo user | N3 |
| M | HR_MANAGER tự `updateUserPermissions(roleCodes: SUPER_ADMIN)` | `FORBIDDEN` (thiếu `settings.rbac.manage`) | N4 |
| N | EMPLOYEE gọi `users` / `rbacPeople` | `FORBIDDEN` đúng permission | N10/N23 |
| O | Body-cap: GraphQL 5MB / session 20KB / files CL 600MB | `413` cả ba | N27 |
| P | `GET /.env` ở cả hai cổng; `GET /health` :3001 | `/.env` → 404 (đúng baseline); `/health` → 200 `{status, service, env, time}` | xem I-3 |

Các probe thay đổi dữ liệu đều nằm trên DB dev local: các lần login tạo session mới, hai email reset gửi vào Mailpit local, 7 attempt sai mật khẩu của một identity **không tồn tại** (khoá throttle 15 phút chỉ áp identity giả đó). Không có user/thực thể nghiệp vụ nào bị tạo hay sửa (đã xác minh cho trường hợp L).

---

## 3. Quan sát mới — mức Info (không qua 7-Question Gate để thành finding)

Theo `triage-validation`, các mục dưới đây thuộc nhóm không gửi standalone được (GraphQL introspection đơn độc, thiếu security headers, banner disclosure). Ghi nhận để hardening nội bộ, **không** tính là finding mới:

- **I-1. Introspection mở ở development.** Không xác thực vẫn truy vấn được `__schema` khi chạy dev server. Code đã có gate production (`noIntrospectionInProduction` chặn `__schema` và `__type` khi `isProduction`). Khuyến nghị: không coi đây là lỗ hổng nếu production thật sự chạy `NODE_ENV=production`; cần xác minh lại trên bản build production (vẫn trong nhóm needs-validation).
- **I-2. Response trực tiếp từ backend :3001 không có security headers.** JSON của backend không mang CSP/`nosniff`/`X-Frame-Options`; headers chỉ có ở tầng frontend proxy (`next.config.ts`) và Caddy. Trong compose production, backend không được publish port ra ngoài (chỉ có proxy 8080 và các backing service bind loopback), nên bề mặt phơi nhiễm thực tế thấp. Khuyến nghị hardening: thêm `nosniff` tối thiểu ở backend để phòng trường hợp port bị publish nhầm.
- **I-3. Lộ thông tin tối thiểu.** `X-Powered-By: Next.js` trên frontend; `/health` công khai trả `env` + thời gian; thông báo lỗi validation của GraphQL có gợi ý tên field ("Did you mean …?") — ngay cả khi introspection bị tắt ở production, việc dò tên field vẫn khả thi từng ký tự qua lỗi validation. Mức độ Info; chấp nhận được với API nội bộ, chỉ cần lưu ý không đặt tên field chứa bí mật.
- **I-4. Cap tổng files ở tầng proxy frontend ≈ 501MB** (20 file × 25MB theo cấu hình mặc định) trước khi chạm giới hạn backend/Caddy. Không phải bypass (vẫn là con số hữu hạn và bị chặn sớm bởi Caddy 130MB ở đường deploy chuẩn), nhưng khi chạy `next dev` trực tiếp không qua Caddy thì tải trọng tối đa trước khi chạm backend vẫn lớn. Ghi nhận để cân nhắc giảm số file mặc định hoặc đặt cap cứng tổng ở proxy.

---

## 4. Phụ lục — các tín hiệu đã tự rút lại (retraction)

### R-1. "Bearer qua API bị lỗi, `viewer` trả null"

- **Tín hiệu ban đầu:** sau khi login bằng SUPER_ADMIN, query `viewer` bằng Bearer trả `null` và `departments` trả `UNAUTHENTICATED` — trông như session-resolution không nhận Bearer.
- **Bằng chứng bác bỏ:** gửi lại với token trích xuất đúng từ response thô (trước khâu redact của chính script probe) → `viewer` và `departments` hoạt động bình thường.
- **Nguyên nhân:** script probe của lượt này redact trường `token` trong body **trước** khi trích xuất để dùng lại, khiến Bearer gửi đi thực chất là chuỗi `<redacted>`. Lỗi nằm ở công cụ đo, không phải ứng dụng.
- **Ngày rút:** 2026-12-15. (Lưu ý phụ: Bearer gửi **qua FE proxy** vẫn bị bỏ qua vì route frontend chỉ chuyển tiếp cookie đã xác thực thành Bearer ở hop nội bộ — hành vi fail-closed, không phải lỗ hổng.)

### R-2. "Files route không chặn body lớn trước parse"

- **Tín hiệu ban đầu:** gửi `Content-Length: 30MB` nhưng chỉ gửi một phần thân → timeout không có response, trông như route không trả 413 theo header khai báo.
- **Bằng chứng bác bỏ:** với `Content-Length: 600MB` (vượt cap tổng ≈501MB) route trả `413` ngay lập tức; 30MB nằm **dưới** cap cấu hình nên handler chờ đúng 30MB thân như thiết kế.
- **Ngày rút:** 2026-12-15.

---

## 5. Còn để mở (needs-validation khi deploy thật, giữ nguyên từ audit gốc)

1. **Production build:** introspection bị chặn thật (`__schema`/`__type`) và CSP production không chứa `'unsafe-eval'` — cần bắn lại trên bản `next build`/`mes-prod` chạy production.
2. **Caddy/CDN thực tế (N27):** `request_body 130MB` hoạt động ra sao trước frontend container; CDN (nếu có) có cap riêng nào chồng lên không.
3. **Sentry DSN (N15):** môi trường chạy có đặt DSN không; nếu có, kiểm tra dashboard `mes_project` không còn token trong URL sau khi cố tình trigger lỗi với query chứa token giả.
4. **CSP nonce (N26):** ngoại lệ `'unsafe-inline'` chỉ hết khi toàn bộ app chuyển sang dynamic rendering — quyết định sản phẩm, không phải việc vá lẻ.

---

## 6. Kết luận

Cả 32 mục N1–N32 của đợt audit 2026-12-15 12:02 đều đã có bản vá trong working tree; các đường nguy hiểm nhất (throttle, leo quyền SUPER_ADMIN, reset-mật-khẩu chết, đổi-email không mật khẩu, webhook không replay-guard) đã được xác minh trực tiếp bằng request thật qua Burp ở lượt này. Lượt hunt bổ sung không tìm thấy lỗ hổng mới nào vượt qua 7-Question Gate — chỉ còn các quan sát Info ở mục 3 và các điểm needs-validation ở mục 5 cần kiểm chứng trên môi trường deploy thật. Working tree vẫn **chưa commit**; việc commit/push/archive change `fix-security-audit-2026-12` chờ chỉ đạo tiếp theo.
