# Proposal

## Why

Lượt rà soát 2026-12-15 đối chiếu 9 tài liệu tham chiếu ở gốc repo với code tại `e1d9913` cho thấy phần lớn tài liệu không còn phản ánh dự án hiện tại: hai file diagram dừng từ 24/10, SQL tham chiếu chỉ có 28/61 bảng của Drizzle schema, `SYSTEM_PROCESS_FLOW.md` và `AGENTS.md` chưa có module Shoptify đã ship, và cả spec `tooling/reference-docs` lẫn bốn tài liệu đều trỏ tới `SYSTEM_PROCESS_FLOW-en.md` — file không tồn tại. Đây là lần đồng bộ có chủ đích để các tài liệu tham chiếu (vốn là nguồn dẫn đường cho người và agent) khớp lại với hệ thống thật.

## What Changes

- **`DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`**: mở rộng thành bản phản chiếu đầy đủ schema Drizzle hiện tại — toàn bộ 61 bảng từ `backend/src/db/schema.ts` (gồm cụm better-auth, `department_permissions`, `bug_reports`, 9 bảng `telegram_*`, `user_notifications`, `export_artifacts`, `auth_attempts`, `shopify_webhook_dedup` và 15 bảng `shoptify_*`), giữ nguyên vai trò file tham chiếu/seed mẫu và các registry/seed hiện có; mục VIEWS bị loại bỏ vì bốn view trong SQL mẫu không xuất hiện trong migrations hay code (đã kiểm chứng bằng tìm kiếm toàn repo) — tài liệu tham chiếu không mô tả những gì hệ thống không tạo.
- **`DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md`**: tái sinh từ SQL đã cập nhật (mermaid `erDiagram`), đủ entity theo từng nhóm như index hiện tại, không còn mục views; số bảng tuyên bố trong tài liệu phải khớp số bảng thật.
- **`SYSTEM_ARCHITECTURE_DIAGRAM.md`**: cập nhật module map và các diagram còn lại theo `SYSTEM_ARCHITECTURE.md` hiện tại (thêm Shoptify, Bug Reports; đối chiếu core engines/auth flow với code).
- **`SYSTEM_PROCESS_FLOW.md`**: bổ sung hai app đã ship còn thiếu — Shopify Commerce (`shoptify`) và Bug Reports (`bug-reports`) — theo đúng mẫu trình bày của các app hiện có, và đối chiếu các flow RBAC với mô hình department/personal hiện tại trong code/spec (`core/authorization`, `frontend/settings`), sửa những điểm lệch tìm thấy.
- **`AGENTS.md`**: bổ sung Shoptify vào danh sách app modules (kèm module code `shoptify`) và vào stack table (3 gói `@shopify/*`); bổ sung index tới các tài liệu tham chiếu còn thiếu theo spec `tooling/reference-docs` (hai file diagram, hai tài liệu Telegram); sửa mọi tham chiếu `SYSTEM_PROCESS_FLOW-en.md` thành `SYSTEM_PROCESS_FLOW.md`.
- **`SYSTEM_ARCHITECTURE.md`**: bổ sung Sentry (observability) và module telegram-accounts/multi-account web client vào các mục liên quan (tổ chức module / integration / cross-cutting), ở mức kiến trúc tương xứng với văn phong hiện có.
- **`API_CONTACT_SPECIFICATION.md`**: sửa câu liệt kê app ở đầu tài liệu để gồm cả Bug Reports (nội dung GraphQL đã đầy đủ 259/259 operations, không đổi contract); sửa tham chiếu `SYSTEM_PROCESS_FLOW-en.md`.
- **`TELEGRAM_BOT_ARCHITECTURE.md`**: bổ sung `commands/logout.ts` vào module catalog.
- **`TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`**: sửa link tới design của change đã archive (`openspec/changes/archive/2026-11-21-replace-telegram-client-with-embedded-web/design.md`).
- **`openspec/specs/tooling/reference-docs/spec.md`** (thông qua delta của change này): sửa tên file trong requirement từ `SYSTEM_PROCESS_FLOW-en.md` thành `SYSTEM_PROCESS_FLOW.md`, và mở rộng danh sách tài liệu được index trong `AGENTS.md` gồm cả hai tài liệu Telegram.

Không thay đổi hành vi hệ thống, không đổi code ứng dụng, không đổi GraphQL contract hay database thật — thuần đồng bộ tài liệu và chỉ mục tài liệu. Không có thay đổi breaking.

## Capabilities

### New Capabilities
<!-- None: không tạo capability mới. -->

### Modified Capabilities
- `tooling/reference-docs`: sửa tên file `SYSTEM_PROCESS_FLOW-en.md` → `SYSTEM_PROCESS_FLOW.md` trong requirement "Agent guidelines index every reference document" và mở rộng danh sách tài liệu phải được index (thêm `TELEGRAM_BOT_ARCHITECTURE.md`, `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`); các requirement còn lại giữ nguyên.

## Impact

- Chỉ chạm tới 9 file tài liệu ở gốc repo (`AGENTS.md`, `API_CONTACT_SPECIFICATION.md`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md`, `SYSTEM_ARCHITECTURE.md`, `SYSTEM_ARCHITECTURE_DIAGRAM.md`, `SYSTEM_PROCESS_FLOW.md`, `TELEGRAM_BOT_ARCHITECTURE.md`, `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`) và delta spec của `tooling/reference-docs`.
- Nguồn đối chiếu: `backend/src/db/schema.ts` + migrations trong `backend/drizzle/` (cho SQL/diagram DB), `backend/src/graphql/schema.ts` (đã xác minh đủ trong API spec), cây thư mục `backend/src`/`frontend/src` và các spec trong `openspec/specs/` (cho architecture/process flow).
- Không thêm dependency. Không chạy migration, không sửa seed thật; SQL tham chiếu là tài liệu/read-only đối chiếu, không phải file chạy trong deploy.
