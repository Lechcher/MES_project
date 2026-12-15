# Tasks

## 1. I-1 — Khóa gate introspection production bằng test (spec: backend/graphql-api)

- [x] 1.1 Thêm test hồi quy với cấu hình production (`isProduction`) chứng minh document chứa `__schema` và document chứa `__type` đều bị từ chối ở bước validation trước khi resolver chạy, trong khi document thường vẫn validate/execute được — chạy file test backend tương ứng và xác nhận pass.
- [x] 1.2 Giữ nguyên/bổ sung test phía development/test chứng minh introspection vẫn được phép ngoài production để khóa cả hai phía của gate — chạy cùng file test và xác nhận pass.

## 2. I-3c — Lỗi validation GraphQL ở production không gợi ý tên (spec: backend/graphql-api)

- [x] 2.1 Trong đường validation của `backend/src/graphql/index.ts`, khi `isProduction` thì cắt mệnh đề gợi ý "Did you mean …?" khỏi message của lỗi do `validate()` trả về, giữ nguyên `locations` và `extensions.code` — unit test: production config + document sai tên field cho message không chứa "Did you mean", dev config vẫn chứa.
- [x] 2.2 Chạy test GraphQL hiện liên quan (`backend` GraphQL/validation tests) và xác nhận không regression: các scenario unknown field/argument vẫn trả `VALIDATION_FAILED` như spec — toàn bộ file test liên quan pass.

## 3. I-2 — Security header tối thiểu ở backend trực tiếp (spec: backend/graphql-api)

- [x] 3.1 Thêm `X-Content-Type-Options: nosniff` tập trung cho mọi response backend trong `backend/src/index.ts` (hook dùng chung đã đăng ký trước route) — unit/integration test khẳng định header có mặt trên response `/health` và GraphQL.
- [x] 3.2 Kiểm tra các đường trả `Response` thô hiện có (preflight CORS 204, download file qua `content-disposition`): bổ sung header tường minh tại điểm hook không chạm tới nếu cần — test hoặc probe trực tiếp lên backend xác nhận cả ba đường đều có `nosniff` và không đường nào phát `X-Powered-By`.

## 4. I-3a/I-3b — Giảm lộ thông tin tối thiểu (spec: frontend/browser-security, deployment/container-stack)

- [x] 4.1 Đặt `poweredByHeader: false` trong `frontend/next.config.ts` — tải một trang/typecheck frontend trong dev và xác nhận response không còn `X-Powered-By`.
- [x] 4.2 Bỏ trường `env` khỏi `GET /health` trong `backend/src/index.ts` sau khi rà soát consumer trong repo (compose healthcheck chỉ dùng status code; kiểm tra Caddy/monitoring/`API_CONTACT_SPECIFICATION.md` không đọc trường này) — test `/health` khẳng định body còn `{status, service, time}` và không có `env`; healthcheck compose vẫn hợp lệ theo cấu hình hiện tại.

## 5. I-4 — Trần tổng cứng 130MB cho upload ở proxy frontend (spec: backend/attachment-storage)

- [x] 5.1 Thêm `MES_UPLOAD_MAX_TOTAL_BYTES` (mặc định 130MB, giá trị không hợp lệ dùng mặc định) và cho `maxUploadBodyBytes()` trong `frontend/src/app/api/mes/files/route.ts` trả `Math.min(giá trị suy từ file×số-file + headroom, trần tổng)` — unit test xác nhận: mặc định trần hiệu lực là 130MB dù cấu hình 20×25MB; cấu hình nhỏ hơn trần vẫn giữ nguyên giới hạn cũ.
- [x] 5.2 Thêm test cho route/hàm kiểm tra: request khai báo `content-length` vượt trần tổng bị từ chối `413` trước auth/parse với message hiện tại; request trong trần đi tiếp như trước — chạy test frontend liên quan và xác nhận pass.
- [x] 5.3 Ghi `MES_UPLOAD_MAX_TOTAL_BYTES=136314880` kèm chú thích khớp trần Caddy 130MB vào `.env.example` của frontend (và ghi chú mirror ở backend `.env.example` chỉ để tài liệu, nêu rõ backend chưa enforce) — kiểm tra file đã chứa biến và chú thích.

## 6. Kiểm chứng tích hợp

- [x] 6.1 Chạy unit test backend (`cd backend && bun run test`) và frontend (`cd frontend && bun test src/`), typecheck hai phía và `bunx biome check` — toàn bộ pass, không regression so với nền hiện tại.
- [x] 6.2 Probe trực tiếp dev server (frontend :3000, backend :3001): introspection dev vẫn chạy; response backend trực tiếp có `nosniff` và không `X-Powered-By`; frontend không `X-Powered-By`; `/health` không có `env`; upload khai báo vượt 130MB bị `413` — ghi lại kết quả probe vào PR/commit description khi apply.
