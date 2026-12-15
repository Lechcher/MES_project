# Design

Xem `proposal.md` để biết động lực và phạm vi; tài liệu này chỉ ghi các quyết định kỹ thuật cho 4 quan sát I-1…I-4 của báo cáo retest 2026-12-15 21:22.

## Context

- **I-1:** `backend/src/graphql/index.ts` đã có `noIntrospectionInProduction` (chặn `__schema`/`__type` khi `config.isProduction`, tức `MES_ENV=production` qua `backend/src/config.ts`). Lượt hunt chỉ xác minh được phía dev (introspection mở). Spec hiện tại (`backend/graphql-api`) đã nêu production bị từ chối, nhưng chưa có test khóa hành vi này với cấu hình production, và chưa nêu trường hợp caller đã xác thực.
- **I-2:** Backend (Elysia, `backend/src/index.ts`) đặt headers thủ công theo từng route (`corsHeaders`, `content-type`, `content-disposition`…); không có security header mặc định. Frontend (`frontend/next.config.ts` `headers()`) và Caddy đã có header set đầy đủ cho đường đi chuẩn qua proxy.
- **I-3:** Frontend phát `X-Powered-By: Next.js` (mặc định của Next.js, chưa tắt bằng `poweredByHeader`). Backend `/health` (`backend/src/index.ts:193`) trả `{status, service, env, time}`. Consumer duy nhất của `/health` trong repo là healthcheck của `docker/docker-compose.prod.yml`, chỉ kiểm tra `r.ok` — không đọc trường `env`. Cảnh báo trong spec hiện tại ở `deployment/container-stack`: scenario "Healthy API" đang khẳng định health trả cả tên môi trường — change này sửa lại scenario đó.
- **I-4:** `frontend/src/app/api/mes/files/route.ts`: `maxUploadBodyBytes()` = `MES_UPLOAD_MAX_FILE_BYTES` (mặc định 25MB) × `MES_UPLOAD_MAX_FILES_PER_REQUEST` (mặc định 20) + headroom ≈ 501MB; cap được kiểm bằng `declaredLengthExceeds` trên `content-length` khai báo trước auth/parse. Backend áp per-file và per-request-count nhưng không có trần tổng. Caddy (`docker/Caddyfile`) đã đặt `request_body { max_size 130MB }` ở mọi site — nhưng khi chạy `next dev` trực tiếp :3000 không qua Caddy thì trần hiệu lực là ~501MB.

## Goals / Non-Goals

**Goals:**
- Khóa hành vi gate introspection production bằng test hồi quy (hành vi giữ nguyên như người dùng đã chốt).
- Backend tự bảo vệ tối thiểu khi bị truy cập trực tiếp: `nosniff` trên mọi response, không `X-Powered-By`.
- Frontend không phát `X-Powered-By`; `/health` không lộ tên môi trường; lỗi validation GraphQL ở production không gợi ý tên field/type/argument.
- Proxy upload frontend có trần tổng cứng 130MB mặc định (khớp Caddy), cấu hình được qua `MES_UPLOAD_MAX_TOTAL_BYTES`, kể cả khi cấu hình file×số-file lớn hơn.

**Non-Goals:**
- Không đổi mặc định introspection ở dev/test (không thêm env opt-in) — quyết định đã chốt: giữ gate production + test.
- Không xử lý các điểm needs-validation của báo cáo (kiểm chứng trên production build/`mes-prod`, hành vi Caddy/CDN thật, Sentry DSN, ngoại lệ CSP nonce `'unsafe-inline'`) — chỉ là việc xác minh khi deploy, không phải sửa code trong change này.
- Không thay đổi giới hạn per-file (25MB) hay số file/request (20) ở backend; không thêm trần tổng ở backend (tầng proxy + Caddy đã chặn; backend vẫn chịu per-file limit). Chunked-no-`content-length` vẫn không chặn trước parse ở proxy như hiện nay (đã document từ N27) — trần tổng chỉ áp lên giá trị khai báo như cơ chế hiện có.
- Không bổ sung CSP/`X-Frame-Options` cho backend: backend chỉ trả JSON/file đã kiểm soát; `nosniff` là mức tối thiểu đã khuyến nghị trong báo cáo. (`X-Frame-Options: DENY` cho backend để cân nhắc khi apply; nếu thêm thì ghi vào test cùng đợt, không bắt buộc.)

## Decisions

### I-1: Giữ gate production, khóa bằng test ở tầng validation/execution
- Thêm unit test với `AppConfig` production (`isProduction: true`): document chứa `__schema` và document chứa `__type` đều bị `validate()` từ chối (qua `extraValidationRules`), kể cả khi test đi qua đường execution có session hợp lệ nếu harness hiện có hỗ trợ sẵn; đồng thời document thường (vd `viewer`/query đơn giản) vẫn validate và execute được ở production config.
- Giữ nguyên test phía dev/test nếu đã có (introspection được phép) để khóa cả hai phía.
- Cập nhật spec `backend/graphql-api` (MODIFIED "Versioned GraphQL transport"): nêu rõ từ chối với mọi caller kể cả đã xác thực, và dev/test được phép là hành vi có chủ đích.
- *Phương án đã loại:* tắt introspection mặc định ở mọi môi trường, bật bằng env — người dùng đã chọn giữ gate production + test; phương án này cũng có thể phá tooling dev (codegen/GraphiQL) ngoài dự kiến.

### I-2: Header mặc định ở tầng app Elysia thay vì từng route
- Thêm `X-Content-Type-Options: nosniff` vào mọi response backend bằng cơ chế tập trung của Elysia app hiện có trong `backend/src/index.ts` (hook `onAfterHandle` đã đăng ký trước các route, có quyền ghi `set.headers`), thay vì rải vào từng handler.
- Kiểm tra các đường trả `Response` thô hiện có (preflight 204 ở `onRequest`/CORS, đường download file trả artifact với `content-disposition`): nếu hook không chạm tới các response này, đặt header tường minh tại các điểm đó — tiêu chí nghiệm thu là probe trực tiếp lên :3001 (`/health`, GraphQL, file download, preflight) đều có `nosniff`.
- Không thêm `X-Powered-By` ở backend (Elysia/Bun không tự phát header này — chỉ cần test/probe xác nhận vắng mặt, như scenario đã viết trong spec delta).
- *Phương án đã loại:* chỉ thêm header ở các route chính (`/health`, GraphQL) — dễ sót đường file/preflight/error, đúng bề mặt mà khuyến nghị hardening nhắm tới.

### I-3a: Tắt `X-Powered-By` ở frontend bằng cấu hình Next.js
- Đặt `poweredByHeader: false` trong cấu hình export của `frontend/next.config.ts`. Không cần middleware/header ghi đè (Next.js hỗ trợ trực tiếp tùy chọn này).

### I-3b: `/health` bỏ trường `env`
- Bỏ `env: config.env` khỏi object trả về của `GET /health`; giữ `status`, `service`, `time`.
- Kiểm tra consumer trước khi sửa: healthcheck trong `docker/docker-compose.prod.yml` chỉ dùng `r.ok`; rà soát thêm compose/Caddy/monitoring trong repo để chắc không nơi nào đọc `env` từ body (đã rà nhanh lúc lập kế hoạch — không có).
- Spec `deployment/container-stack` MODIFIED: scenario "Healthy API" đổi thành health trả tên service mà không nêu môi trường chạy.

### I-3c: Gỡ gợi ý tên trong lỗi validation GraphQL ở production
- graphql-js 16.14.2 (đang dùng) nhúng gợi ý "Did you mean …?" trực tiếp trong các specified rules (`FieldsOnCorrectType`, `KnownArgumentNames`, `KnownTypeNames`, `PossibleTypeExtensions`, `ValuesOfCorrectType`) và không có rule/option công khai để tắt. Tự viết lại các rule này là quá nặng và dễ trôi theo bản vá graphql-js.
- **Quyết định:** post-process danh sách lỗi do `validate()` trả về khi `isProduction` — cắt mệnh đề gợi ý khỏi `message` (mẫu `Did you mean …?` kèm dấu chấm câu kết thúc nếu có) trước khi lỗi được chuyển thành GraphQL error response, giữ nguyên `locations`/`extensions.code` (`VALIDATION_FAILED`). Chỉ áp dụng cho lỗi validation; lỗi runtime từ resolver không chứa gợi ý kiểu này.
- *Phương án đã loại:* (1) thay/copyspecified rules — chi phí bảo trì cao; (2) chấp nhận gợi ý như hiện tại — trái với yêu cầu đã chốt trong proposal; (3) sanitize mọi error message ở tầng HTTP response — làm mờ cả message nghiệp vụ hợp lệ, phạm vi rộng hơn cần thiết.
- Ràng buộc: việc cắt phải bảo toàn phần đầu của message (tên field sai vẫn được nêu để debug phía client dev), và chỉ kích hoạt khi `isProduction`; dev/test giữ nguyên hành vi để hỗ trợ phát triển. Test hồi quy: production config + document sai tên field → message không chứa "Did you mean"; development config → vẫn chứa.

### I-4: Trần tổng cứng ở proxy frontend, `min(derived, total)`
- Thêm hằng số mặc định `DEFAULT_MAX_TOTAL_UPLOAD_BYTES = 130 * 1024 * 1024` (khớp `request_body 130MB` của Caddy) và hàm đọc env `MES_UPLOAD_MAX_TOTAL_BYTES` bằng cùng mẫu `positiveIntEnv` hiện có (unset/NaN/≤0 → mặc định).
- `maxUploadBodyBytes()` trả `Math.min(maxFileBytes * maxFiles + headroom hiện tại, totalCeiling)`. Hệ quả: cấu hình hợp lệ nhỏ hơn 130MB vẫn hoạt động như trước; cấu hình file×số-file lớn hơn bị trần tổng chặn — bao gồm cả trường hợp mặc định 20×25MB.
- Giữ nguyên cơ chế kiểm tra: `declaredLengthExceeds(request, maxUploadBodyBytes())` trước auth/parse, trả `413` với cùng message `"The upload exceeds the maximum request size."`.
- Thêm `MES_UPLOAD_MAX_TOTAL_BYTES=136314880` (130MB) vào nơi khai báo env phía frontend chạy (`.env.example` tương ứng) kèm chú thích khớp trần Caddy; cân nhắc ghi mirror ở backend `.env.example` chỉ để tài liệu, vì backend không enforce trần tổng trong change này (ghi rõ trong comment để tránh hiểu nhầm là đã enforce hai phía).
- *Phương án đã loại:* (1) giảm mặc định số file/file-size — đổi hành vi nghiệp vụ ngoài khuyến nghị và vẫn không có trần cứng độc lập; (2) chỉ giảm/khóa cứng số hằng số 130MB không qua env — kém linh hoạt khi Caddy đổi cấu hình; (3) enforce thêm ở backend — backend nhận multipart đã qua proxy/Caddy ở đường chuẩn, và việc đọc tổng trước parse ở backend là thay đổi lớn hơn bề mặt quan sát (proxy :3000); ghi nhận là việc tương lai nếu cần.

## Risks / Trade-offs

- [Post-process message validation lệ thuộc mẫu chuỗi "Did you mean" của graphql-js] → Cắt bằng regex hẹp chỉ trên lỗi từ `validate()` và chỉ ở production; test khóa cả hai phía (có/không gợi ý) nên khi nâng cấp graphql-js làm đổi mẫu chuỗi, test sẽ đỏ và buộc rà soát lại thay vì âm thầm lộ.
- [Bỏ `env` khỏi `/health` phá consumer ngoài repo chưa biết] → Đã rà consumer trong repo (compose healthcheck chỉ cần status); `/health` là endpoint vận hành nội bộ, không thuộc API contract công khai trong `API_CONTACT_SPECIFICATION.md` (sẽ xác nhận khi apply). Rollback: thêm lại trường nếu phát hiện phụ thuộc.
- [Trần tổng 130MB làm request hợp lệ theo cấu hình cũ (vd 10 file × 20MB qua `next dev` trực tiếp) bị 413] → Đây là chủ đích của thay đổi và khớp đường production (Caddy vốn đã chặn ở 130MB); cấu hình hạ per-file/số-file xuống dưới trần vẫn qua bình thường. Ghi rõ trong `.env.example`/PR description khi apply.
- [Hook tập trung của Elysia có thể không chạm response trả thẳng (`new Response`) ở preflight/download] → Tiêu chí nghiệm thu ghi rõ phải probe đủ các đường response trực tiếp; nếu sót, đặt header tường minh tại các điểm đó trong cùng đợt sửa.
- [Test production-config cho introspection dùng config giả lập có thể lệch với production thật] → `isProduction` suy ra từ `MES_ENV` qua `resolveEnv`/`resolveConfig` hiện có; test nên đi qua đường dựng config thật nếu harness cho phép, và mục needs-validation trên production build thật vẫn giữ nguyên ngoài phạm vi change.

## Migration Plan

Không có migration dữ liệu hay schema. Triển khai như các thay đổi cấu hình/hành vi thông thường: sửa code + test, chạy unit test/typecheck/lint của backend và frontend, probe trực tiếp các endpoint đã nêu trên dev server. Rollback từng phần độc lập: (I-3b) thêm lại `env` vào `/health`; (I-3c) bỏ post-process; (I-4) đặt `MES_UPLOAD_MAX_TOTAL_BYTES` lớn hoặc revert `Math.min`; (I-2) bỏ hook header. I-1/I-3a thuần test/cấu hình, revert không ảnh hưởng hành vi.
