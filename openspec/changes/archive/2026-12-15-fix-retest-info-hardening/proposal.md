# Proposal

## Why

Lượt retest + hunt 2026-12-15 21:22 (`docs/bug-hunting/2026-12-15_2122-retest-n1-n32-va-hunt-burp.md`) xác nhận cả 32 lỗ hổng N1–N32 đã vá và không có finding mới nào qua 7-Question Gate, nhưng để lại 4 quan sát mức Info (I-1…I-4) đáng hardening nội bộ trước khi deploy thật: introspection chỉ được chặn bằng gate production chưa có test hồi quy khóa chặt hành vi này; response trực tiếp từ backend (:3001) không có security headers tối thiểu; một số thông tin tối thiểu bị lộ (`X-Powered-By`, trường `env` trong `/health`, gợi ý tên field trong lỗi validation GraphQL); và cap tổng dung lượng upload ở proxy frontend (~501MB mặc định) lớn hơn nhiều so với trần Caddy 130MB ở đường deploy chuẩn khi chạy không qua Caddy.

## What Changes

- **I-1 — Introspection (giữ gate production, khóa bằng test):** giữ nguyên hành vi hiện tại (`__schema`/`__type` bị từ chối khi `isProduction`, xem `backend/src/graphql/index.ts`), bổ sung test hồi quy chứng minh cấu hình production từ chối cả hai trường introspection kể cả với caller đã xác thực, đồng thời ordinary operations vẫn hoạt động; làm rõ trong spec rằng introspection ở dev/test là hành vi có chủ đích. Không đổi mặc định tắt-toàn-bộ (đã chốt với người dùng: giữ gate production + test).
- **I-2 — Security headers tối thiểu ở backend:** mọi response trực tiếp từ backend (kể cả khi port 3001 bị publish nhầm ra ngoài) đều mang `X-Content-Type-Options: nosniff`; cân nhắc thêm `X-Frame-Options: DENY` cho nhất quán (chi tiết trong design). Frontend/Caddy giữ nguyên header set hiện có.
- **I-3 — Giảm lộ thông tin tối thiểu:**
  - Tắt `X-Powered-By: Next.js` ở frontend (`poweredByHeader: false`).
  - `/health` của backend không còn trả trường `env` (vẫn trả `status`, `service`, `time` — các consumer hiện tại trong repo chỉ cần các trường này; kiểm tra trước khi sửa).
  - Lỗi validation GraphQL ở production không còn gợi ý tên field ("Did you mean …?"); ở dev/test giữ nguyên để hỗ trợ phát triển. Nếu graphql-js không có rule tắt gợi ý sẵn, sanitize message ở tầng production (chi tiết trong design).
- **I-4 — Trần tổng cứng cho upload ở proxy frontend:** thêm trần tổng tuyệt đối mặc định **130MB** theo env `MES_UPLOAD_MAX_TOTAL_BYTES` (khớp `request_body 130MB` của Caddy), áp dụng trong `maxUploadBodyBytes()` của `frontend/src/app/api/mes/files/route.ts` bằng cách lấy `min(giá trị suy từ file×số-file, trần tổng)`; giá trị env không hợp lệ (≤0, NaN) thì dùng mặc định 130MB. Giới hạn per-file/per-request của backend giữ nguyên. Thêm env vào `.env.example` của frontend (và backend nếu design quyết định mirror).
- Kiểm chứng lại bằng unit test, typecheck, lint và (khi apply) các probe tương ứng trên dev server; các điểm needs-validation ở mục 5 của báo cáo (production build thật, Caddy/CDN, Sentry DSN, CSP nonce) **ngoài phạm vi** change này — chỉ ghi nhận, không xử lý tại đây.

Không có thay đổi breaking nào về API contract: `/health` mất trường `env` là thay đổi response nhưng không consumer nào trong repo dùng trường này (sẽ xác minh khi apply); upload vượt 130MB tổng vốn đã bị Caddy chặn ở production nên không phá luồng hợp lệ.

## Capabilities

### New Capabilities
<!-- None: mọi thay đổi đều thuộc capability hiện có. -->

### Modified Capabilities
- `backend/graphql-api`: làm rõ yêu cầu introspection (production từ chối `__schema`/`__type` với mọi caller; dev/test được phép có chủ đích) và thêm yêu cầu lỗi validation ở production không gợi ý tên field; thêm yêu cầu response backend mang header chống sniffing tối thiểu khi truy cập trực tiếp.
- `frontend/browser-security`: bổ sung yêu cầu frontend không phát `X-Powered-By`.
- `deployment/container-stack`: yêu cầu health endpoint của API không lộ tên môi trường chạy.
- `backend/attachment-storage`: bổ sung trần tổng cứng cho dung lượng upload của một request ở tầng proxy, mặc định 130MB và cấu hình được.

## Impact

- Backend: `backend/src/graphql/index.ts` (validation rules/sanitize gợi ý field ở production), `backend/src/index.ts` (header tối thiểu cho response trực tiếp + `/health` bỏ `env`), cùng unit test tương ứng trong `backend/`.
- Frontend: `frontend/next.config.ts` (`poweredByHeader: false`), `frontend/src/app/api/mes/files/route.ts` (`maxUploadBodyBytes()` áp trần tổng 130MB), `.env.example` tương ứng.
- Không thêm dependency mới. Không đổi GraphQL schema, domain tokens (`REQ/ACT/PEN/APP/REJ/CAN/OVERDUE`, leave codes, `OPEN/IN_PROGRESS/FIXED`) hay các luồng nghiệp vụ. Không chạm các ngoại lệ đã document của đợt trước (CSP `'unsafe-inline'` ở production, chunked-no-content-length ở proxy) — ngoài phạm vi.
