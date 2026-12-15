# Design

Xem `proposal.md` để biết toàn bộ phát hiện của lượt rà soát 2026-12-15 và phạm vi; tài liệu này ghi quyết định kỹ thuật cho cách đồng bộ từng tài liệu.

## Context

- Nguồn sự thật cho dữ liệu là `backend/src/db/schema.ts` (63 bảng qua `pgTable`) cùng các migration trong `backend/drizzle/`; SQL tham chiếu hiện có 28 bảng và dừng ở `notifications`, thiếu toàn bộ cụm sinh sau (better-auth, telegram accounts/settings, bug reports, shoptify, `department_permissions`, `export_artifacts`, `auth_attempts`, dedup webhook).
- Bốn view trong SQL tham chiếu (`v_user_leave_balances`, `v_kpi_audit_level1_company`, `v_kpi_audit_level2_department`, `v_kpi_audit_level3_employee`) không xuất hiện ở bất cứ đâu trong `backend/drizzle/`, `backend/src` hay `frontend/src` (đã kiểm chứng bằng tìm kiếm toàn repo) — chúng chỉ tồn tại trong file mẫu, nên mục VIEWS được loại bỏ khỏi cả SQL lẫn diagram thay vì giữ lại như thể hệ thống đang tạo chúng.
- `SYSTEM_ARCHITECTURE.md` và `API_CONTACT_SPECIFICATION.md` vừa được cập nhật trong `e1d9913` (cả 259 GraphQL operations đều có mặt trong API spec), nên phần việc ở hai file này chỉ là các sửa điểm (thiếu Sentry/telegram-accounts, liệt kê app, reference tên file), không phải viết lại.
- Bốn tài liệu (`AGENTS.md`, `API_CONTACT_SPECIFICATION.md`, `SYSTEM_ARCHITECTURE.md`, `SYSTEM_ARCHITECTURE_DIAGRAM.md`) cùng trỏ tới `SYSTEM_PROCESS_FLOW-en.md`; file thật trên đĩa là `SYSTEM_PROCESS_FLOW.md`.
- Repo có quy định diff tối thiểu và ưu tiên sửa file hiện có; không có sẵn tooling sinh tài liệu.

## Goals / Non-Goals

**Goals:**
- Mọi bảng trong Drizzle schema xuất hiện trong `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`, và mọi entity trong DB diagram khớp SQL — kiểm chứng được bằng script đếm/so sánh danh sách, không phải đọc tay.
- Hai ứng dụng đã ship (`shoptify`, `bug-reports`) xuất hiện trong `AGENTS.md`, `SYSTEM_PROCESS_FLOW.md` và `SYSTEM_ARCHITECTURE_DIAGRAM.md` ở mức tương xứng tài liệu hiện có.
- Không còn tham chiếu tới file không tồn tại (`SYSTEM_PROCESS_FLOW-en.md`, đường dẫn change chưa archive) trong các tài liệu đã chạm.

**Non-Goals:**
- Không sửa code ứng dụng, schema DB thật, migration hay seed; SQL tham chiếu không được dùng làm nguồn chạy thật trong thay đổi này.
- Không viết lại văn phong/toàn bộ nội dung các tài liệu đang hiện hành (`SYSTEM_ARCHITECTURE.md`, `API_CONTACT_SPECIFICATION.md`): chỉ sửa điểm lệch đã xác định.
- Không thêm hệ thống sinh tài liệu tự động (CI job hay script commit vào repo) — đồng bộ lần này là thủ công có script hỗ trợ tạm thời và kiểm chứng chéo bằng script đếm/so sánh.
- Không kiểm chứng sâu từng câu trong `SYSTEM_PROCESS_FLOW.md`/`TELEGRAM_BOT_ARCHITECTURE.md` đối với mọi thay đổi hành vi từ tháng 10–12; chỉ đối chiếu các mục đã xác định lệch (app còn thiếu, RBAC department/personal, lệnh logout) và các tuyên bố kiến trúc chính.

## Decisions

### Nguồn sự thật theo từng tài liệu
- **SQL + DB diagram** ← `backend/src/db/schema.ts` (định nghĩa bảng/cột/constraint) đối chiếu `backend/drizzle/` khi cần thứ tự/kiểu chính xác; phần registry/seed sẵn có trong SQL (modules, permissions, ticket states, leave codes...) được giữ nguyên trừ khi code/seed thật đã đổi.
- **Architecture / Process Flow / Telegram docs** ← cây thư mục code hiện tại và các spec đã sync trong `openspec/specs/` (đặc biệt `core/authorization`, `frontend/shoptify`, `backend/bug-reports`, `core/telegram-bot`, `core/telegram-web-client`); văn phong và cấu trúc mục hiện có của từng tài liệu được giữ làm khuôn.
- **AGENTS.md** ← `package.json` hai phía (phiên bản/dependency), navigation/menu trong frontend và module registry trong seed/code (danh sách app).
- *Phương án đã loại:* dùng `pg_dump` từ DB đang chạy để sinh SQL — phụ thuộc môi trường, lẫn trạng thái migration/seed của máy đó và có rủi ro lộ dữ liệu; schema.ts trong repo là nguồn ổn định, kiểm chứng được bằng diff.

### Sinh SQL bằng script trích xuất từ Drizzle schema, rà soát tay phần còn lại
- Trích xuất danh sách bảng/cột/kiểu/khóa từ `schema.ts` bằng script tạm (parse các khai báo `pgTable`), sinh khung `CREATE TABLE` cho các bảng còn thiếu theo đúng định dạng của file (kiểu dữ liệu dạng SQL, `PK`/`FK`/`NOT NULL` như các bảng hiện có), rồi rà soát tay các điểm script không suy ra được (check constraints, default, index, quan hệ).
- Thứ tự bảng trong file: giữ nguyên thứ tự hiện tại, chèn bảng mới theo nhóm nghiệp vụ gần nhất (auth ngay sau `users`, telegram sau `app_settings`/`notifications`, shoptify ở cuối trước phần seed/index nếu file tổ chức như vậy tại thời điểm apply — kiểm tra cấu trúc file trước khi chèn).
- *Phương án đã loại:* viết tay toàn bộ 35 bảng — chậm và dễ sai kiểu/ràng buộc; sinh script xong bỏ luôn không rà soát — rủi ro sai ngữ nghĩa constraint.

### DB diagram tái sinh entity từ SQL, quan hệ/nhóm viết tay
- Các khối `erDiagram` entity (thuộc tính + PK/FK) sinh từ SQL đã cập nhật bằng cùng kiểu trích xuất; phần quan hệ (`||--o{`), cách chia diagram theo nhóm và legend viết/rà soát tay như cấu trúc index hiện tại (Full, Code Registries, Organization & Identity, RBAC & Audit, Jobs & Projects, Planning/Attendance/Leave, Performance & KPI, Platform Settings & Notifications, thêm nhóm Telegram và Shoptify, bỏ mục Database Views (các view không tồn tại trong code/migrations)).
- Số bảng tuyên bố trong câu mở đầu phải bằng số entity thật trong file sau tái sinh.
- *Phương án đã loại:* giữ nguyên các diagram cũ và chỉ thêm entity thiếu — các diagram cũ còn mô tả view/cột không còn tồn tại, thêm vào sẽ giữ lại thông tin sai.

### Hai app mới trong Process Flow viết theo khuôn app hiện có
- Mỗi app mới có ba mục con như các app 1–5: Functions & Operational Flow, Functional Screens & Role-Based Display, Print & Export Functions (mục này ghi rõ "không có"/đường export thật nếu app không có chức năng đó — ví dụ Shoptify có export riêng theo spec `frontend/shoptify`, Bug Reports đối chiếu code `bugReports`).
- Phần RBAC/UI rendering của Process Flow được đối chiếu với `core/authorization` và `frontend/settings` hiện tại; chỉ sửa các tuyên bố mâu thuẫn với mô hình department/personal đã ship, không viết lại toàn bộ ma trận quyền.
- *Phương án đã loại:* thêm app mới ở cuối tài liệu bằng văn phong tự do — sẽ lệch khuôn và khó đối chiếu về sau.

### Sửa tên file thay vì tạo bản sao `-en`
- Mọi tham chiếu `SYSTEM_PROCESS_FLOW-en.md` → `SYSTEM_PROCESS_FLOW.md` trong bốn tài liệu và trong delta spec `tooling/reference-docs`; không tạo file `-en` mới (tránh hai bản cùng nội dung phải nuôi song song).
- Link design trong `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` trỏ tới đường dẫn đã archive đầy đủ (`openspec/changes/archive/2026-11-21-replace-telegram-client-with-embedded-web/design.md`).

### Không commit script sinh tài liệu
- Script trích xuất/phân tích dùng một lần đặt ngoài repo (ví dụ `/tmp/opencode/`); phần kiểm chứng để lại dưới dạng lệnh đếm/so sánh chạy lại được ghi trong tasks (danh sách bảng SQL vs schema.ts, entity diagram vs SQL, kiểm tra link tương đối tồn tại).
- *Phương án đã loại:* commit script vào `docs/`/`tools/` — thêm bề mặt bảo trì cho một lần đồng bộ; nếu sau này cần tái sinh định kỳ, đó là change riêng.

## Risks / Trade-offs

- [SQL sinh từ script có thể sai ngữ nghĩa ràng buộc/default so với Drizzle] → Rà soát tay từng bảng mới trước khi chốt; kiểm chứng chéo bằng cách đối chiếu số thứ tự cột và các `CHECK`/`UNIQUE` trong `schema.ts` cho bảng đã sửa thêm.
- [Diagram 63 entity phình to, khó đọc ở "Full ER Diagram"] → Giữ cấu trúc hiện tại (full + theo nhóm); phần full là đối chiếu toàn vẹn, người đọc tra cứu theo nhóm.
- [Đối chiếu Process Flow/RBAC có thể phát hiện lệch sâu hơn dự kiến, phình phạm vi] → Ranh giới đã chốt: chỉ sửa tuyên bố mâu thuẫn trực tiếp với spec/code hiện hành trong các mục chạm tới; lệch sâu ngoài phạm vi liệt kê ở proposal thì ghi nhận trong PR description, không mở rộng giữa chừng.
- [Sửa tên file trong spec `tooling/reference-docs` làm sai lệch lịch sử spec] → Đó là chủ đích của MODIFIED requirement trong change này (tài liệu thật trên đĩa là nguồn tên chuẩn); archive sẽ đồng bộ main spec tương ứng.

## Migration Plan

Không có migration dữ liệu hay hạ tầng. Triển khai theo từng nhóm tài liệu (xem tasks), mỗi nhóm tự kiểm chứng bằng script đếm/so sánh tương ứng. Rollback: toàn bộ thay đổi là tài liệu — revert commit là đủ, không có trạng thái hệ thống nào bị ảnh hưởng.
