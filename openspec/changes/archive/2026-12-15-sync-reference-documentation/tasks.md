# Tasks

## 1. DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql — đủ 63 bảng

- [x] 1.1 Trích xuất danh sách bảng/cột/kiểu/khóa từ `backend/src/db/schema.ts` bằng script tạm và đối chiếu với các `CREATE TABLE` hiện có trong SQL; rà soát tay phần registry/seed hiện tại của SQL (modules, permissions, ticket states, leave codes) với seed/code thật và sửa điểm lệch — đầu ra là danh sách bảng còn thiếu + lệch cần sửa, lưu ra file tạm để dùng cho 1.2.
- [x] 1.2 Bổ sung vào SQL các bảng còn thiếu (better-auth `session`/`account`/`verification`, `department_permissions`, `bug_reports`, 9 bảng `telegram_*`, `user_notifications`, `export_artifacts`, `auth_attempts`, `shopify_webhook_dedup`, 15 bảng `shoptify_*`) theo định dạng sẵn có của file, chèn theo nhóm nghiệp vụ; rà soát tay check constraint/default/unique của từng bảng mới đối chiếu `schema.ts` — kiểm chứng: script so sánh tập tên bảng trong SQL với tập tên bảng trích từ `schema.ts` cho kết quả khớp hoàn toàn (61 bảng).
- [x] 1.3 Loại bỏ mục VIEWS khỏi SQL: đã xác nhận bốn view (`v_user_leave_balances`, `v_kpi_audit_level1_company`, `v_kpi_audit_level2_department`, `v_kpi_audit_level3_employee`) không xuất hiện trong `backend/drizzle/`, `backend/src/` hay `frontend/src/`; xoá toàn bộ section views và đánh số lại các section phía sau — kiểm chứng: `grep -c "CREATE OR REPLACE VIEW" DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` bằng 0 và không còn nhắc tên bốn view trong SQL.

## 2. DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md — tái sinh từ SQL

- [x] 2.1 Tái sinh các khối entity mermaid (`erDiagram`) từ SQL đã cập nhật ở task 1.2 (thuộc tính, PK/FK), giữ cấu trúc index theo nhóm hiện có và thay mục "Database Views" bằng nhóm Telegram + Shoptify; viết/rà soát tay các quan hệ parent–child — kiểm chứng: script đếm entity trong diagram bằng số bảng trong SQL (61), và câu mở đầu tuyên bố đúng con số đó.
- [x] 2.2 Rà soát link neo (anchor) trong mục lục và mọi đường dẫn tài liệu liên quan trong file — kiểm chứng: mọi anchor `#...` trỏ tới heading tồn tại trong file.

## 3. AGENTS.md — Shoptify, stack và index tài liệu

- [x] 3.1 Thêm module Shoptify vào dòng app modules (tên hiển thị + code `shoptify`) và bổ sung 3 gói `@shopify/*` vào stack table đúng hàng Backend — kiểm chứng: `grep -ci shoptify AGENTS.md` > 0 và các gói `@shopify/*` trong `backend/package.json` đều xuất hiện trong AGENTS.md.
- [x] 3.2 Bổ sung vào mục tài liệu tham chiếu các liên kết còn thiếu để đủ 9 tài liệu theo spec đã sửa (`AGENTS_GIT.md`, hai file diagram, `TELEGRAM_BOT_ARCHITECTURE.md`, `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`, đổi `SYSTEM_PROCESS_FLOW-en.md` → `SYSTEM_PROCESS_FLOW.md`) mỗi tài liệu một dòng mô tả — kiểm chứng: script trích mọi link tương đối trong AGENTS.md và xác nhận file đích tồn tại trên đĩa.

## 4. SYSTEM_ARCHITECTURE.md + SYSTEM_ARCHITECTURE_DIAGRAM.md

- [x] 4.1 Bổ sung Sentry vào cross-cutting/architecture notes và module telegram-accounts (multi-account web client, trỏ tới `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`) vào module catalog/integration ở mức kiến trúc — kiểm chứng: `grep -ci sentry SYSTEM_ARCHITECTURE.md` > 0 và có nhắc `telegram-accounts`.
- [x] 4.2 Cập nhật `SYSTEM_ARCHITECTURE_DIAGRAM.md`: đưa Shoptify và Bug Reports vào System & Module Map, đối chiếu các mục Core Engines / Authorization / KPI & Audit với chương tương ứng trong `SYSTEM_ARCHITECTURE.md` hiện tại, sửa tham chiếu `SYSTEM_PROCESS_FLOW-en.md` — kiểm chứng: headings của diagram có mục cho hai app mới và `grep -c "SYSTEM_PROCESS_FLOW-en" SYSTEM_ARCHITECTURE_DIAGRAM.md` bằng 0.

## 5. SYSTEM_PROCESS_FLOW.md — hai app mới và đối chiếu RBAC

- [x] 5.1 Thêm mục cho app Shopify Commerce (`shoptify`) và Bug Reports (`bug-reports`) theo khuôn ba mục con của các app hiện có (Functions & Operational Flow; Functional Screens & Role-Based Display; Print & Export), nội dung lấy từ `openspec/specs/frontend/shoptify/`, `openspec/specs/backend/bug-reports/` và routes/component trong code — kiểm chứng: tài liệu có mục cho cả hai app với đủ ba mục con và tên màn hình/đường dẫn khớp code thật.
- [x] 5.2 Đối chiếu mục Authorization & UI Rendering / Permission Matrix với `openspec/specs/core/authorization/` và code settings hiện tại (mô hình department/personal sau refactor); sửa các tuyên bố mâu thuẫn tìm thấy, không viết lại toàn bộ ma trận — kiểm chứng: liệt kê được các sửa đổi đã làm khi đối chiếu và không còn tuyên bố nào trái với spec `core/authorization` trong phạm vi đã rà.

## 6. API spec và hai tài liệu Telegram — sửa điểm

- [x] 6.1 `API_CONTACT_SPECIFICATION.md`: bổ sung Bug Reports vào câu liệt kê app ở đoạn mở đầu và đổi tham chiếu `SYSTEM_PROCESS_FLOW-en.md` → `SYSTEM_PROCESS_FLOW.md`; không đụng tới phần nội dung GraphQL đã đủ 259/259 operations — kiểm chứng: `grep -c "SYSTEM_PROCESS_FLOW-en" API_CONTACT_SPECIFICATION.md` bằng 0 và script đếm operations (như cách đã dùng lúc rà soát) vẫn cho 0 thiếu.
- [x] 6.2 `TELEGRAM_BOT_ARCHITECTURE.md`: bổ sung `commands/logout.ts` vào module catalog (mục Authentication Surface hoặc mục con phù hợp) — kiểm chứng: mọi file trong `backend/src/telegram/commands/` (trừ `*.test.ts`) đều được nhắc trong catalog.
- [x] 6.3 `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`: sửa đường dẫn tới design đã archive thành `openspec/changes/archive/2026-11-21-replace-telegram-client-with-embedded-web/design.md` — kiểm chứng: file đích tồn tại trên đĩa.

## 7. Quét tham chiếu chéo còn sót

- [x] 7.1 Quét toàn bộ 9 tài liệu (và `DESIGN.md` nếu có nhắc) tìm `SYSTEM_PROCESS_FLOW-en` và các đường dẫn tương đối khác tới file không tồn tại; sửa hết các đường dẫn chết trong phạm vi 9 file này — kiểm chứng: script kiểm tra link tương đối trong 9 file cho 0 đích không tồn tại (ngoài các URL tuyệt đối http/https và anchor nội bộ đã kiểm ở 2.2).

## 8. Kiểm chứng cuối

- [x] 8.1 Chạy lại toàn bộ kiểm chứng của các nhóm trên trong một lượt: parity bảng SQL ↔ `schema.ts`, entity diagram ↔ SQL, đếm operations API spec, kiểm tra link — mọi script đều xanh.
- [x] 8.2 `openspec validate sync-reference-documentation --strict` hợp lệ; `git diff --stat` chỉ chứa 9 file tài liệu đích (không đổi code ứng dụng) — xác nhận bằng danh sách file trong diff.
