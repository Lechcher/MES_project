# Tài khoản test (development database)

Các tài khoản dưới đây được tạo bởi `bun run db:seed` trong **development
database** (dev pod `mes-dev`, Postgres `localhost:5433`). Chúng tồn tại trong DB
dev đã seed; production không bao giờ chạy seed. Mật khẩu dùng chung cho mọi tài
khoản — giá trị này cũng đã có sẵn trong `src/db/seed.ts` (`DEV_SEED_PASSWORD`),
nên tài liệu này không tiết lộ thêm secret mới.

> Lưu ý: repo công khai trên GitHub — cân nhắc **không commit** file này (hoặc
> giữ trong `.gitignore` cục bộ) nếu không muốn danh sách login hiển thị công
> khai. Mật khẩu dev đã nằm sẵn trong lịch sử seed của repo.

## Cách đăng nhập

- **Web:** http://localhost:3000/signin — nhập **email** hoặc **user code** + mật khẩu.
- **API:** `POST /api/v1/graphql` với mutation `login(input: { email, password })`
  (hoặc `{ userCode, password }`) — nhận `session.token`, gửi tiếp ở header
  `Authorization: Bearer <token>`.

**Mật khẩu chung (dev seed):**

```
MES-dev-seed-2026!
```

## 5 tài khoản demo — mỗi role một tài khoản

Đây là các tài khoản chính để test phân quyền theo vai trò:

| Email | User code | Tên | Role | Department |
| --- | --- | --- | --- | --- |
| `super.admin@mes.local` | `V0000000` | Alex Morgan | `SUPER_ADMIN` | HQ |
| `tech.lead@mes.local` | `V0000001` | Priya Raman | `TECH_LEAD` | HQ |
| `hr.manager@mes.local` | `V0000002` | Hana Suzuki | `HR_MANAGER` | HQ |
| `dept.head@mes.local` | `V0000003` | Diego Alvarez | `DEPT_HEAD` | ENG |
| `employee@mes.local` | `V0000004` | Mina Park | `EMPLOYEE` | ENG |

## Tài khoản staff bổ sung (role `EMPLOYEE`)

Dùng để test dữ liệu nhiều người trong department, calendar/attendance, leave
ledger và task scoping:

| Email | User code | Tên | Department | Active |
| --- | --- | --- | --- | --- |
| `linh.tran@mes.local` | `V0000005` | Linh Tran | ENG-CORE | ✅ |
| `bao.nguyen@mes.local` | `V0000006` | Bao Nguyen | ENG-CORE | ✅ |
| `quang.pham@mes.local` | `V0000007` | Quang Pham | ENG-CORE | ✅ |
| `mai.le@mes.local` | `V0000008` | Mai Le | ENG-QA | ✅ |
| `duc.vo@mes.local` | `V0000009` | Duc Vo | ENG-QA | ✅ |
| `hoa.do@mes.local` | `V0000010` | Hoa Do | ENG-FAB | ✅ |
| `nam.hoang@mes.local` | `V0000011` | Nam Hoang | ENG-FAB | ✅ |
| `thu.dang@mes.local` | `V0000012` | Thu Dang | HQ-OPS | ✅ |
| `son.bui@mes.local` | `V0000013` | Son Bui | HQ-OPS | ✅ |
| `minh.ngo@mes.local` | `V0000014` | Minh Ngo | HQ | ❌ inactive — dùng để test bộ lọc active/inactive |

## Mỗi role nhìn thấy gì / làm được gì

| Role | Phạm vi dữ liệu | Ghi chú khi test |
| --- | --- | --- |
| `SUPER_ADMIN` | Toàn bộ hệ thống | Xem được Audit Log, RBAC, webhook; là role duy nhất tự xác nhận violation ticket của chính mình |
| `TECH_LEAD` | Toàn bộ hệ thống | Giống SA **trừ** quản lý account (create/edit/reset/lock), quyền violation ticket, và penalty leave `UAL`/`USL` (chỉ SA + HR) |
| `HR_MANAGER` | Company-wide (mọi department) | Thấy user directory; **không** thấy menu RBAC/webhook; biết gán penalty leave `UAL`/`USL` |
| `DEPT_HEAD` | Chỉ department `ENG` | Chỉ tạo/ticket trong department mình; duyệt ticket & leave của ENG |
| `EMPLOYEE` | Chỉ bản ghi của chính mình | **Không** tạo được ticket cho người khác; approve/return bị ẩn; **hủy ticket của chính mình** và nộp bug report được |

Ví dụ test nhanh: đăng nhập `employee@mes.local` → Jobs chỉ thấy ticket của
Mina Park, nút `+ Create New Ticket` không hiện; đăng nhập
`hr.manager@mes.local` → thấy ticket toàn công ty, các nút export/print hoạt
động.

## Seed lại từ đầu

```bash
podman pod start mes-dev          # nếu dev pod chưa chạy
cd backend && bun run db:migrate  # áp dụng migration mới nhất
cd backend && bun run db:seed     # seed idempotent; từ chối chạy trên production
```

Seed tạo: 15 tài khoản, 104 ticket trải đủ vòng đời (`REQ`→`ACT`→`PEN`→
`APP`/`REJ`, `CAN`, `OVERDUE`), 75 dòng attendance tháng hiện tại.

## Liên quan

- `docs/DEVELOPMENT.md` — hướng dẫn dev stack và cách trỏ backend vào DB dev.
- `src/db/seed.ts` — nguồn dữ liệu của bảng trên (`DEMO_USERS`, `STAFF_USERS`,
  `DEV_SEED_PASSWORD`).
- Frontend e2e dùng chính các tài khoản này (xem
  `frontend/tests/tests/jobs/*.spec.ts`).
## Ma trận quyền (RBAC) là dữ liệu — đọc khi test

Quyền hạn thực tế đến từ **ma trận permission** trong database, không phải
tên role trong code. Điều này có nghĩa:

- Sửa ma trận trong màn RBAC (Settings → RBAC) làm thay đổi ngay những gì
  server chấp nhận ở request tiếp theo — không cần khởi động lại backend.
- Có thể đặt **quyền cho từng ban ngành** (thành viên của ban ngành đó hưởng
  theo), tạo **vai trò tùy chỉnh**, và đặt **quyền riêng cho từng tài khoản**
  (cấp thêm hoặc thu hồi một quyền; thu hồi luôn thắng mọi lớp còn lại).
- Thứ tự tính quyền: quyền của vai trò → quyền của ban ngành → quyền riêng
  của tài khoản (cấp thêm, rồi thu hồi). Quyền chỉ đến từ ban ngành hoạt động
  trong phạm vi ban ngành đó.
- Các bảng seed mặc định theo ma trận đã rà soát: xem
  `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` (mục *Reviewed default matrix*).
  Nếu một test kỳ vọng quyền mặc định mà DB đã bị chỉnh (ví dụ bị thu hồi
  hàng loạt khi test UI), hãy cấp lại theo bảng đó trước khi chạy.
- Không thể tự thu hồi quyền `settings.rbac.manage` của chính mình (qua vai
  trò, ban ngành, hay quyền riêng), không thể bỏ vai trò cuối cùng của mình,
  và vai trò đang là vai trò duy nhất của một user thì không xóa được.
