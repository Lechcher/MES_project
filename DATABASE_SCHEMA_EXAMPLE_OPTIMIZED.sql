-- =============================================================================
-- SYSTEM DATABASE SCHEMA (PostgreSQL) - OPTIMIZED / EXPANSION-READY
-- =============================================================================
-- Architecture : Modular App-based (Odoo-like Architecture)
--
-- Purpose
--   Optimized, expansion-ready reference schema for the MES prototype. It
--   refactors the original DATABASE_SCHEMA_EXAMPLE.sql and closes the gaps
--   found when reviewing the schema against SYSTEM_ARCHITECTURE.md,
--   SYSTEM_ARCHITECTURE_DIAGRAM.md and SYSTEM_PROCESS_FLOW.md:
--     * persistence for the Telegram notification engine / Settings config
--     * task state history + approval metadata (traceable lifecycle)
--     * leave-fund ledger (AL / TOIL) + overtime records backing TOIL
--     * constrained status/type fields instead of free-text VARCHAR
--     * a normalized attachment store
--     * KPI rule configuration + a per-event score ledger (reproducible)
--     * global code registries carrying their metadata (name, color, rules)
--     * a module registry as the extension point for future apps
--     * department/division hierarchy
--     * housekeeping: complete timestamps, soft-delete, an updated_at trigger,
--       broader index coverage, and idempotent seed data
--
-- Scope
--   Reference schema. PostgreSQL dialect — the dialect the running system now
--   uses: the prototype stores the same model through Drizzle ORM, and the
--   Drizzle schema in backend/src/db/schema.ts is authoritative at runtime.
--   Session and password-reset token tables belong to the auth library and are
--   not modelled here. Idempotent: safe to re-run
--   (CREATE ... IF NOT EXISTS / OR REPLACE, and ON CONFLICT DO NOTHING seeds).
--   Planned modules (Recruitment, Payroll, Assets) are represented by the
--   `modules` registry extension point only; their domain tables are out of scope.
--
-- Section map
--   1. Enum types
--   2. Helper function
--   3. Global code registries
--   4. Modules registry (extension point)
--   5. Organization & identity
--   6. RBAC (roles, permissions) & system audit
--   7. Jobs & Projects
--   8. Planning, attendance & leave funds
--   9. Performance & KPI
--  10. Platform settings & notifications
--  11. Views (leave balances, KPI audit levels)
--  12. Indexes
--  13. updated_at triggers
--  14. Seed data (idempotent)
-- =============================================================================

-- gen_random_uuid() is built into PostgreSQL 13+; no extension is required.

-- -----------------------------------------------------------------------------
-- 1. ENUM TYPES
-- -----------------------------------------------------------------------------

DO $$ BEGIN
    CREATE TYPE priority_enum AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_type_enum AS ENUM ('HOURLY', 'DAILY', 'MULTI_DAY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE approval_status_enum AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_request_type_enum AS ENUM ('EXTENSION', 'LATE_EXPLANATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE notification_status_enum AS ENUM ('PENDING', 'SENT', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE department_type_enum AS ENUM ('DEPARTMENT', 'DIVISION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE leave_entry_type_enum AS ENUM ('ACCRUAL', 'USAGE', 'ADJUSTMENT', 'EXPIRY', 'CARRY_OVER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- -----------------------------------------------------------------------------
-- 2. HELPER FUNCTION
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 3. GLOBAL CODE REGISTRIES
--    Codes are the shared, system-wide vocabulary. The codes themselves are
--    unchanged from the docs; the tables add the metadata the docs describe.
-- -----------------------------------------------------------------------------

-- Ticket state codes + identifying colors (workflow: REQ -> ACT -> PEN -> {APP | REJ})
CREATE TABLE IF NOT EXISTS ticket_states (
    code        VARCHAR(10)  PRIMARY KEY,          -- REQ, ACT, PEN, APP, REJ, CAN, OVERDUE
    name        VARCHAR(40)  NOT NULL,             -- Requested, Active, Pending, ...
    color       VARCHAR(30)  NOT NULL,             -- White, Yellow, Blue, Green, Orange, Red, Red (Warning)
    description TEXT,
    is_terminal BOOLEAN      NOT NULL DEFAULT FALSE,
    sort_order  SMALLINT     NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Leave / time-off codes + payroll & timekeeping rules
CREATE TABLE IF NOT EXISTS leave_codes (
    code               VARCHAR(10) PRIMARY KEY,    -- AL, UAL, SL, USL, PL, ML, CL, EL, LWP, TOIL, VTO
    name               VARCHAR(60) NOT NULL,
    category           VARCHAR(20) NOT NULL,       -- PAID, UNPAID, INSURANCE, SPECIAL
    is_paid            BOOLEAN     NOT NULL DEFAULT FALSE,
    payroll_rule       TEXT        NOT NULL,       -- human-readable payroll/timekeeping rule
    deducts_wage       BOOLEAN     NOT NULL DEFAULT FALSE,
    is_penalty         BOOLEAN     NOT NULL DEFAULT FALSE,  -- e.g. UAL / USL
    is_balance_tracked BOOLEAN     NOT NULL DEFAULT FALSE,  -- AL / TOIL drawn from a fund
    sort_order         SMALLINT    NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 4. MODULES REGISTRY (extension point for the modular app design)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS modules (
    code        VARCHAR(30)  PRIMARY KEY,          -- jobs, planning, performance, settings (+ future apps)
    name        VARCHAR(80)  NOT NULL,
    description TEXT,
    is_enabled  BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order  SMALLINT     NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 5. ORGANIZATION & IDENTITY
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS departments (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                  VARCHAR(20) NOT NULL UNIQUE,
    name                  VARCHAR(120) NOT NULL,
    department_type       department_type_enum NOT NULL DEFAULT 'DEPARTMENT',
    parent_id             UUID REFERENCES departments(id) ON DELETE SET NULL,  -- hierarchy
    manager_id            UUID,                                                -- FK added after users
    auto_forking_enabled  BOOLEAN NOT NULL DEFAULT TRUE,                       -- Auto-forking Engine
    is_active             BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at            TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Drizzle/better-auth name for this table is `user` (singular); credentials
-- are stored in `account` (section 11.1), so `password_hash` below is part
-- of this reference schema only.
CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_code     VARCHAR(20) NOT NULL UNIQUE,
    full_name     VARCHAR(120) NOT NULL,
    email         VARCHAR(160) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Department manager relationship (resolved after `users` exists)
ALTER TABLE departments DROP CONSTRAINT IF EXISTS fk_departments_manager;
ALTER TABLE departments
    ADD CONSTRAINT fk_departments_manager
    FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL;

-- -----------------------------------------------------------------------------
-- 6. RBAC & SYSTEM AUDIT
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS roles (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(50) NOT NULL UNIQUE,       -- the five system codes, or a custom role code created in Settings
    name        VARCHAR(100) NOT NULL,
    description TEXT,
    is_system   BOOLEAN NOT NULL DEFAULT FALSE,    -- TRUE for the five seeded system roles: never deletable
    data_scope  VARCHAR(20),                       -- custom roles only: ALL | COMPANY_WIDE | DEPARTMENT_ONLY | PERSONAL (NULL = system role, scope from code)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_roles_code_format  CHECK (code ~ '^[A-Z][A-Z0-9_]{1,49}$'),
    CONSTRAINT ck_roles_data_scope   CHECK (data_scope IS NULL OR data_scope IN ('ALL','COMPANY_WIDE','DEPARTMENT_ONLY','PERSONAL'))
);

-- Idempotent migration for databases created before custom roles existed.
ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE roles ADD COLUMN IF NOT EXISTS data_scope VARCHAR(20);
UPDATE roles SET is_system = TRUE WHERE code IN ('SUPER_ADMIN','TECH_LEAD','HR_MANAGER','DEPT_HEAD','EMPLOYEE');
ALTER TABLE roles DROP CONSTRAINT IF EXISTS ck_roles_code;
ALTER TABLE roles ADD CONSTRAINT ck_roles_code_format CHECK (code ~ '^[A-Z][A-Z0-9_]{1,49}$');
ALTER TABLE roles ADD CONSTRAINT ck_roles_data_scope CHECK (data_scope IS NULL OR data_scope IN ('ALL','COMPANY_WIDE','DEPARTMENT_ONLY','PERSONAL'));

CREATE TABLE IF NOT EXISTS permissions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(100) NOT NULL UNIQUE,      -- e.g. jobs.ticket.create
    module_code VARCHAR(30) NOT NULL REFERENCES modules(code) ON DELETE CASCADE,
    description TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_roles (
    id          TEXT PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id     UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_user_roles UNIQUE (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
    id            TEXT PRIMARY KEY,
    role_id       UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    granted_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_role_permissions UNIQUE (role_id, permission_id)
);

-- Per-user permission overrides: one GRANT or DENY per user and permission.
-- A DENY always wins over every role grant; a GRANT adds a capability the
-- roles do not give. The effective set is enforced per request, so a change
-- here takes effect without a deployment.
CREATE TABLE IF NOT EXISTS user_permissions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    effect        VARCHAR(10) NOT NULL,            -- GRANT | DENY
    set_by        UUID REFERENCES users(id) ON DELETE SET NULL,  -- administrator who set the override
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, permission_id),
    CONSTRAINT ck_user_permissions_effect CHECK (effect IN ('GRANT','DENY'))
);

CREATE TABLE IF NOT EXISTS system_audit_logs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    module_code   VARCHAR(30) REFERENCES modules(code) ON DELETE SET NULL,  -- originating app module (nullable; NULL = unattributed)
    action        VARCHAR(100) NOT NULL,           -- USER_LOCK, PERMISSION_CHANGE, TASK_CANCEL, ...
    resource_type VARCHAR(50)  NOT NULL,           -- USER, TASK, LEAVE, PERMISSION, ...
    resource_id   VARCHAR(100),
    old_data      JSONB,
    new_data      JSONB,
    ip_address    INET,
    user_agent    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Idempotent migration for databases created before module attribution existed.
ALTER TABLE system_audit_logs ADD COLUMN IF NOT EXISTS module_code VARCHAR(30) REFERENCES modules(code) ON DELETE SET NULL;

-- -----------------------------------------------------------------------------
-- 7. JOBS & PROJECTS
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS projects (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code          VARCHAR(50) NOT NULL UNIQUE,
    name          VARCHAR(150) NOT NULL,
    description   TEXT,
    department_id UUID REFERENCES departments(id) ON DELETE CASCADE,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_code           VARCHAR(30) NOT NULL UNIQUE,
    title               VARCHAR(255) NOT NULL,
    description         TEXT,
    project_id          UUID REFERENCES projects(id) ON DELETE CASCADE,
    task_type           task_type_enum NOT NULL DEFAULT 'DAILY',
    priority            priority_enum  NOT NULL DEFAULT 'MEDIUM',
    state               VARCHAR(10) NOT NULL DEFAULT 'REQ' REFERENCES ticket_states(code),

    -- Assignment
    created_by          UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_to         UUID REFERENCES users(id) ON DELETE SET NULL,
    department_id       UUID REFERENCES departments(id) ON DELETE SET NULL,

    -- Timing
    start_date          TIMESTAMPTZ,
    end_date            TIMESTAMPTZ,               -- Deadline / expiration
    extended_deadline   TIMESTAMPTZ,               -- Deadline after an approved extension

    -- Progress (multi-day tasks: derived from the approved stage ledger; 0 -> 100)
    progress_percentage SMALLINT NOT NULL DEFAULT 0 CHECK (progress_percentage BETWEEN 0 AND 100),

    -- Multi-day only: how many stages the assignee expects the job to take.
    -- Progress is derived from approved MILESTONE completion requests against it.
    planned_stage_count  SMALLINT CHECK (planned_stage_count IS NULL OR planned_stage_count > 0),

    -- Flags / warnings
    is_urgent_hourly    BOOLEAN NOT NULL DEFAULT FALSE,
    is_extension_requested BOOLEAN NOT NULL DEFAULT FALSE,
    is_overdue          BOOLEAN NOT NULL DEFAULT FALSE,
    is_late_submission  BOOLEAN NOT NULL DEFAULT FALSE,

    -- Acceptance / review metadata (traceability)
    approved_by         UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_at         TIMESTAMPTZ,
    reviewed_by         UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at         TIMESTAMPTZ,

    -- Jobs board ordering (fractional key within the state lane; maintained by
    -- triggers: inserts append to the lane end, state changes re-append).
    board_position      DOUBLE PRECISION,

    deleted_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Append-only history of the ticket lifecycle (REQ -> ACT -> PEN -> {APP | REJ}, CAN, OVERDUE)
CREATE TABLE IF NOT EXISTS task_state_transitions (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id    UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    from_state VARCHAR(10) REFERENCES ticket_states(code),
    to_state   VARCHAR(10) NOT NULL REFERENCES ticket_states(code),
    actor_id   UUID REFERENCES users(id) ON DELETE SET NULL,
    reason     TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_progress_logs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id               UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    previous_percentage   SMALLINT NOT NULL DEFAULT 0 CHECK (previous_percentage BETWEEN 0 AND 100),
    new_percentage        SMALLINT NOT NULL CHECK (new_percentage BETWEEN 0 AND 100),
    log_comment           TEXT,
    is_verified_by_manager BOOLEAN NOT NULL DEFAULT FALSE,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_requests (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id            UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_type       task_request_type_enum NOT NULL,   -- EXTENSION | LATE_EXPLANATION
    requested_deadline TIMESTAMPTZ,
    reason             TEXT NOT NULL,
    status             approval_status_enum NOT NULL DEFAULT 'PENDING',
    reviewed_by        UUID REFERENCES users(id) ON DELETE SET NULL,
    review_comment     TEXT,
    reviewed_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Normalized attachment store (replaces repeated attachment_urls JSONB blobs)
CREATE TABLE IF NOT EXISTS attachments (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_type  VARCHAR(40) NOT NULL,              -- TASK, TASK_REQUEST, TASK_COMPLETION_REQUEST,
                                                   -- TASK_COMPLETION_DECISION, LEAVE_REQUEST, ...
    owner_id    UUID NOT NULL,
    url         TEXT NOT NULL,                     -- object key: tasks/<task_id>/<uuid>-<file name>
    file_name   VARCHAR(255),
    mime_type   VARCHAR(120),
    size_bytes  BIGINT,                            -- byte length, shown in the UI without a read
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One submitted work stage awaiting (or carrying) an approval decision.
-- The journey list is the progress ledger: state reuses the ticket codes
-- (PEN awaiting review, APP approved, REJ sent back), scope is MILESTONE for a
-- multi-day stage or FULL_JOB for the whole ticket, and a FULL_JOB approval is
-- the completion signal (no 100% progress gate).
CREATE TABLE IF NOT EXISTS task_completion_requests (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id             UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    requested_by        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope               VARCHAR(20) NOT NULL CHECK (scope IN ('MILESTONE', 'FULL_JOB')),
    title               VARCHAR(255) NOT NULL,
    description         TEXT,
    declared_progress   SMALLINT CHECK (declared_progress IS NULL OR declared_progress BETWEEN 0 AND 100),
    planned_stage_count SMALLINT CHECK (planned_stage_count IS NULL OR planned_stage_count > 0),
    state               VARCHAR(10) NOT NULL DEFAULT 'PEN' REFERENCES ticket_states(code)
                        CHECK (state IN ('PEN', 'APP', 'REJ')),
    decided_by          UUID REFERENCES users(id) ON DELETE SET NULL,
    decided_at          TIMESTAMPTZ,
    decision_reason     TEXT,                       -- mandatory on REJ
    created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- A reopened ticket keeps its earlier decisions: only one entry may be PEN.
CREATE UNIQUE INDEX IF NOT EXISTS uq_task_completion_pending
    ON task_completion_requests(task_id) WHERE state = 'PEN';
CREATE INDEX IF NOT EXISTS idx_task_completion_task  ON task_completion_requests(task_id);
CREATE INDEX IF NOT EXISTS idx_task_completion_state ON task_completion_requests(state);

-- -----------------------------------------------------------------------------
-- 8. PLANNING, ATTENDANCE & LEAVE FUNDS
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS leave_requests (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    leave_code       VARCHAR(10) NOT NULL REFERENCES leave_codes(code),
    start_date       DATE NOT NULL,
    end_date         DATE NOT NULL,
    total_days       NUMERIC(5,1) NOT NULL CHECK (total_days >= 0),
    reason           TEXT NOT NULL,
    handover_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    status           approval_status_enum NOT NULL DEFAULT 'PENDING',
    approved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_leave_request_dates CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS attendance_records (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    work_date      DATE NOT NULL,
    check_in       TIMESTAMPTZ,
    check_out      TIMESTAMPTZ,
    is_late        BOOLEAN NOT NULL DEFAULT FALSE,
    is_early_leave BOOLEAN NOT NULL DEFAULT FALSE,
    leave_code     VARCHAR(10) REFERENCES leave_codes(code),
    working_hours  NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (working_hours >= 0),
    note           TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_attendance_user_date UNIQUE (user_id, work_date)
);

-- AL / TOIL (and other) leave-fund ledger - the source of truth for balances
CREATE TABLE IF NOT EXISTS leave_balance_entries (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    leave_code     VARCHAR(10) NOT NULL REFERENCES leave_codes(code),
    entry_type     leave_entry_type_enum NOT NULL,
    delta_days     NUMERIC(5,1) NOT NULL,          -- positive = accrued, negative = used
    period_year    SMALLINT NOT NULL,
    reference_type VARCHAR(40),                    -- LEAVE_REQUEST, OVERTIME, MANUAL, ...
    reference_id   UUID,
    note           TEXT,
    created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Overtime hours fund that backs TOIL
CREATE TABLE IF NOT EXISTS overtime_records (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    work_date   DATE NOT NULL,
    hours       NUMERIC(5,2) NOT NULL CHECK (hours > 0),
    is_approved BOOLEAN NOT NULL DEFAULT FALSE,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 9. PERFORMANCE & KPI (deterministic engine)
-- -----------------------------------------------------------------------------

-- Configurable point rules. Seeded with the documented bonus/penalty values.
CREATE TABLE IF NOT EXISTS kpi_point_rules (
    code        VARCHAR(40) PRIMARY KEY,
    event       VARCHAR(60) NOT NULL,
    points      SMALLINT NOT NULL,                 -- +10, +20, +5, +50, -15, -5, -2, -10
    description TEXT,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order  SMALLINT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Append-only ledger of every KPI point event (makes scores reproducible/auditable)
CREATE TABLE IF NOT EXISTS kpi_score_events (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id      UUID REFERENCES tasks(id) ON DELETE SET NULL,
    rule_code    VARCHAR(40) NOT NULL REFERENCES kpi_point_rules(code),
    points       SMALLINT NOT NULL,
    period_year  SMALLINT NOT NULL,
    period_month SMALLINT NOT NULL CHECK (period_month BETWEEN 1 AND 12),
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    note         TEXT
);

-- Computed per-user/month snapshot. Derived from kpi_score_events, attendance and
-- leave data (a documented materialization, not an independently edited source).
CREATE TABLE IF NOT EXISTS kpi_monthly_summaries (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_month             SMALLINT NOT NULL CHECK (period_month BETWEEN 1 AND 12),
    period_year              SMALLINT NOT NULL,

    -- Task statistics
    total_tasks_assigned     INT NOT NULL DEFAULT 0,
    completed_on_time        INT NOT NULL DEFAULT 0,   -- +10 points / task
    completed_urgent_on_time INT NOT NULL DEFAULT 0,   -- +20 points / task
    approved_first_time      INT NOT NULL DEFAULT 0,   -- +5 points / task
    overdue_tasks            INT NOT NULL DEFAULT 0,   -- -15 points / task
    rejected_tasks           INT NOT NULL DEFAULT 0,   -- -5 points / task
    extension_requests_count INT NOT NULL DEFAULT 0,   -- -2 points / request

    -- Attendance & leave statistics
    attendance_rate          NUMERIC(5,2) NOT NULL DEFAULT 0,  -- % attendance
    perfect_attendance_bonus INT NOT NULL DEFAULT 0,   -- +50 if 100% attendance
    unapproved_leave_count   INT NOT NULL DEFAULT 0,   -- UAL, USL: -10 points / instance
    late_early_count         INT NOT NULL DEFAULT 0,   -- late/early: -10 points / instance

    -- Deterministic output
    total_kpi_score          INT NOT NULL DEFAULT 0,
    bonus_forfeited          BOOLEAN NOT NULL DEFAULT FALSE,  -- a confirmed violation ticket forfeits this month's bonus

    created_at               TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_kpi_summary_user_period UNIQUE (user_id, period_year, period_month)
);

-- A disciplinary violation filed against an employee. States are the shared
-- ticket codes (REQ, APP, REJ, CAN): a Department Head files REQ and a
-- strictly-higher role confirms it, recording the violation's KPI deduction
-- against the month the ticket was created in.
CREATE TABLE IF NOT EXISTS violation_tickets (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code           VARCHAR(40) NOT NULL UNIQUE,
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id  UUID REFERENCES departments(id) ON DELETE SET NULL,
    issued_by      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    state          VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    confirmed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    confirmed_at   TIMESTAMPTZ,
    rejected_by    UUID REFERENCES users(id) ON DELETE SET NULL,
    rejected_at    TIMESTAMPTZ,
    decision_reason TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_violation_state CHECK (state IN ('DRAFT', 'REQ', 'APP', 'REJ', 'CAN'))
);

CREATE INDEX IF NOT EXISTS idx_violation_user ON violation_tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_violation_department ON violation_tickets(department_id);
CREATE INDEX IF NOT EXISTS idx_violation_issuer ON violation_tickets(issued_by);
CREATE INDEX IF NOT EXISTS idx_violation_state ON violation_tickets(state);

-- -----------------------------------------------------------------------------
-- 10. PLATFORM SETTINGS & NOTIFICATIONS
-- -----------------------------------------------------------------------------

-- Configuration values, including the Telegram bot, alert group chat ID, and
-- webhook URL endpoints for the notification engine.
CREATE TABLE IF NOT EXISTS app_settings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_code VARCHAR(30) NOT NULL REFERENCES modules(code) ON DELETE CASCADE,
    key         VARCHAR(80) NOT NULL,
    value       JSONB,
    is_secret   BOOLEAN NOT NULL DEFAULT FALSE,
    description TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_app_settings_module_key UNIQUE (module_code, key)
);

-- Outbound notification log: one row per delivery attempt on any channel
-- ('TELEGRAM' webhook, 'EMAIL' password-reset mail). A failed attempt keeps
-- status 'FAILED' and its reason in error_message (never the credential).
CREATE TABLE IF NOT EXISTS notifications (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel       VARCHAR(30) NOT NULL DEFAULT 'TELEGRAM',
    template      VARCHAR(60),
    recipient     VARCHAR(120),
    payload       JSONB,
    status        notification_status_enum NOT NULL DEFAULT 'PENDING',
    attempts      SMALLINT NOT NULL DEFAULT 0,
    related_type  VARCHAR(40),
    related_id    UUID,
    error_message TEXT,
    sent_at       TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------------------------------
-- 11. EXTENSION TABLES (AUTH, TELEGRAM, SHOPIFY, PLATFORM)
-- -----------------------------------------------------------------------------
-- Tables added after the original optimized schema, mirroring
-- `backend/src/db/schema.ts` (Drizzle) column for column. The better-auth
-- profile table `user` in Drizzle corresponds to `users` in section 5 above;
-- credentials live in `account` (section 11.1), not on `users`.

-- 11.1 Better-auth identity & login attempts
CREATE TABLE IF NOT EXISTS session (
    id TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL,
    token TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_user ON session(user_id);

CREATE TABLE IF NOT EXISTS account (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    access_token TEXT,
    refresh_token TEXT,
    id_token TEXT,
    access_token_expires_at TIMESTAMPTZ,
    refresh_token_expires_at TIMESTAMPTZ,
    scope TEXT,
    password TEXT,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_user ON account(user_id);

CREATE TABLE IF NOT EXISTS verification (
    id TEXT PRIMARY KEY,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_verification_identifier ON verification(identifier);

CREATE TABLE IF NOT EXISTS auth_attempts (
    id TEXT PRIMARY KEY,
    identity TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    failure_count INTEGER NOT NULL DEFAULT 0,
    first_failure_at TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ NOT NULL,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_identity_ip ON auth_attempts(identity, ip_address);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_locked_until ON auth_attempts(locked_until);


-- 11.2 Department permissions, user inbox, exports & bug reports
CREATE TABLE IF NOT EXISTS department_permissions (
    id TEXT PRIMARY KEY,
    department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_department_permissions UNIQUE (department_id, permission_id)
);
CREATE INDEX IF NOT EXISTS idx_department_permissions_permission ON department_permissions(permission_id);

CREATE TABLE IF NOT EXISTS user_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template TEXT NOT NULL,
    payload TEXT,
    related_type TEXT,
    related_id TEXT,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_user_notifications_template CHECK (template in ('TASK_ACCEPTED', 'TASK_SUBMITTED', 'TASK_APPROVED', 'TASK_RETURNED', 'TASK_CANCELLED', 'TASK_COMPLETION_REQUESTED', 'TASK_COMPLETION_APPROVED', 'TASK_COMPLETION_REJECTED', 'EXTENSION_REQUESTED', 'LATE_SUBMISSION_EXPLAINED', 'LEAVE_REGISTERED', 'LEAVE_APPROVED', 'LEAVE_REJECTED', 'PENALTY_LEAVE_ASSIGNED', 'VIOLATION_TICKET_SUBMITTED', 'VIOLATION_TICKET_CONFIRMED', 'VIOLATION_TICKET_REJECTED', 'SHOPTIFY_ORDER_CREATED', 'SHOPTIFY_ORDER_PAID', 'SHOPTIFY_ORDER_FULFILLED', 'SHOPTIFY_ORDER_CANCELLED', 'SHOPTIFY_REFUND_CREATED', 'SHOPTIFY_ABANDONED_CHECKOUT', 'SHOPTIFY_CUSTOMER_CREATED', 'SHOPTIFY_DISCOUNT_CHANGED', 'SHOPTIFY_GIFT_CARD_ISSUED'))
);
CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_created ON user_notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_read ON user_notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS export_artifacts (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    format TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    byte_size INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_export_artifacts_format CHECK (format in ('PDF', 'XLSX', 'CSV'))
);
CREATE INDEX IF NOT EXISTS idx_export_artifacts_user ON export_artifacts(user_id);

CREATE TABLE IF NOT EXISTS bug_reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    location TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'OPEN',
    claimed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    claimed_at TIMESTAMPTZ,
    fixed_title TEXT,
    fixed_content TEXT,
    resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_bug_reports_state CHECK (state in ('OPEN', 'IN_PROGRESS', 'FIXED'))
);
CREATE INDEX IF NOT EXISTS idx_bug_reports_reporter_created ON bug_reports(reporter_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bug_reports_created ON bug_reports(created_at);


-- 11.3 Telegram module
CREATE TABLE IF NOT EXISTS telegram_webhook_config (
    id TEXT PRIMARY KEY,
    bot_token TEXT,
    alert_group_chat_id TEXT,
    webhook_url TEXT,
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telegram_bot_settings (
    id TEXT PRIMARY KEY,
    bot_token TEXT,
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ai_base_url TEXT,
    ai_api_key TEXT,
    ai_default_model TEXT,
    push_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ai_bot_token TEXT,
    ai_bot_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telegram_links (
    id TEXT PRIMARY KEY,
    telegram_user_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    telegram_chat_id TEXT NOT NULL,
    telegram_username TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_seen_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_telegram_links_telegram_user UNIQUE (telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_telegram_links_user ON telegram_links(user_id);

CREATE TABLE IF NOT EXISTS telegram_link_codes (
    code_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_user ON telegram_link_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_expiry ON telegram_link_codes(expires_at);

CREATE TABLE IF NOT EXISTS telegram_ai_models (
    model_id TEXT PRIMARY KEY,
    display_name TEXT,
    fetched_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_telegram_ai_models_fetched ON telegram_ai_models(fetched_at);

CREATE TABLE IF NOT EXISTS telegram_ai_usage (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    window_start TIMESTAMPTZ NOT NULL,
    query_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telegram_user_prefs (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    selected_model TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telegram_language_prefs (
    telegram_user_id TEXT PRIMARY KEY,
    language TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_telegram_language_prefs_language CHECK (language in ('en', 'vi'))
);

CREATE TABLE IF NOT EXISTS telegram_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    telegram_user_id TEXT NOT NULL,
    phone_number TEXT,
    username TEXT,
    first_name TEXT NOT NULL,
    last_name TEXT,
    avatar_url TEXT,
    encrypted_session TEXT,
    session_iv TEXT,
    session_auth_tag TEXT,
    device_fingerprint TEXT,
    web_slot INTEGER,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_telegram_accounts_user_tg UNIQUE (user_id, telegram_user_id),
    CONSTRAINT uq_telegram_accounts_web_slot UNIQUE (web_slot)
);
CREATE INDEX IF NOT EXISTS idx_telegram_accounts_user ON telegram_accounts(user_id);


-- 11.4 Shopify commerce (shoptify)
CREATE TABLE IF NOT EXISTS shoptify_sessions (
    id TEXT PRIMARY KEY,
    shop TEXT NOT NULL,
    state TEXT NOT NULL,
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    scope TEXT,
    expires TIMESTAMPTZ,
    access_token TEXT NOT NULL,
    user_id BIGINT,
    first_name TEXT,
    last_name TEXT,
    email TEXT,
    account_owner BOOLEAN,
    locale TEXT,
    collaborator BOOLEAN,
    email_verified BOOLEAN,
    refresh_token TEXT,
    refresh_token_expires TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_sessions_shop_state UNIQUE (shop, state)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_sessions_shop ON shoptify_sessions(shop);

CREATE TABLE IF NOT EXISTS shoptify_stores (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    shop_domain TEXT NOT NULL UNIQUE,
    access_token TEXT NOT NULL,
    webhook_secret TEXT,
    scopes TEXT,
    iana_timezone TEXT,
    country_code TEXT,
    primary_domain TEXT,
    contact_email TEXT,
    plan_name TEXT,
    profile_synced_at TIMESTAMPTZ,
    webhook_health TEXT,
    managed_groups TEXT[] NOT NULL DEFAULT '{ORDERS,CATALOG,CUSTOMERS,FINANCE,AUTOMATION,DISCOUNTS,ANALYTICS}'::text[],
    currency TEXT NOT NULL DEFAULT 'USD',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_sync_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_shoptify_stores_groups CHECK (array_length(managed_groups, 1) >= 1 and managed_groups <@ array['ORDERS','CATALOG','CUSTOMERS','FINANCE','AUTOMATION','DISCOUNTS','ANALYTICS']::text[])
);

CREATE TABLE IF NOT EXISTS shoptify_orders (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    shopify_order_id TEXT NOT NULL,
    order_number TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    shipping_address TEXT,
    financial_status TEXT,
    fulfillment_status TEXT,
    order_status TEXT NOT NULL DEFAULT 'OPEN',
    payment_status TEXT,
    return_status TEXT,
    total_price INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    presentment_currency TEXT,
    presentment_total INTEGER,
    cancelled_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    tags TEXT,
    note TEXT,
    has_exception BOOLEAN NOT NULL DEFAULT FALSE,
    exception_reason TEXT,
    shopify_created_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_shoptify_orders_exception_reason CHECK (exception_reason is null or exception_reason in ('ADDRESS_INVALID', 'PAYMENT_HELD', 'OUT_OF_STOCK', 'FRAUD_RISK', 'CUSTOMER_EDIT', 'OTHER')),
    CONSTRAINT uq_shoptify_orders_store_shopify UNIQUE (store_id, shopify_order_id)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_orders_store ON shoptify_orders(store_id);
CREATE INDEX IF NOT EXISTS idx_shoptify_orders_status ON shoptify_orders(store_id, fulfillment_status);
CREATE INDEX IF NOT EXISTS idx_shoptify_orders_exception ON shoptify_orders(has_exception);
CREATE INDEX IF NOT EXISTS idx_shoptify_orders_order_status ON shoptify_orders(store_id, order_status);

CREATE TABLE IF NOT EXISTS shoptify_fulfillments (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES shoptify_orders(id) ON DELETE CASCADE,
    shopify_fulfillment_id TEXT,
    tracking_company TEXT,
    tracking_number TEXT,
    tracking_url TEXT,
    shipment_status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_fulfillments_shopify UNIQUE (order_id, shopify_fulfillment_id)
);

CREATE TABLE IF NOT EXISTS shoptify_refunds (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES shoptify_orders(id) ON DELETE CASCADE,
    shopify_refund_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_refunds_order_shopify UNIQUE (order_id, shopify_refund_id)
);

CREATE TABLE IF NOT EXISTS shoptify_products (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    shopify_product_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_products_store_shopify UNIQUE (store_id, shopify_product_id)
);

CREATE TABLE IF NOT EXISTS shoptify_variants (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES shoptify_products(id) ON DELETE CASCADE,
    store_id TEXT NOT NULL REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    shopify_variant_id TEXT NOT NULL,
    sku TEXT,
    master_sku TEXT,
    price INTEGER,
    cost_of_goods INTEGER,
    available_quantity INTEGER NOT NULL DEFAULT 0,
    min_stock_level INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_variants_store_shopify UNIQUE (store_id, shopify_variant_id)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_variants_master_sku ON shoptify_variants(master_sku);
CREATE INDEX IF NOT EXISTS idx_shoptify_variants_product ON shoptify_variants(product_id);

CREATE TABLE IF NOT EXISTS shoptify_customers (
    id TEXT PRIMARY KEY,
    email TEXT,
    phone TEXT,
    display_name TEXT,
    locale TEXT,
    state TEXT,
    last_order_at TIMESTAMPTZ,
    total_orders_count INTEGER NOT NULL DEFAULT 0,
    total_spent INTEGER NOT NULL DEFAULT 0,
    is_blacklisted BOOLEAN NOT NULL DEFAULT FALSE,
    is_high_risk BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_shoptify_customers_contact CHECK (email is not null or phone is not null)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_customers_email ON shoptify_customers(email);
CREATE INDEX IF NOT EXISTS idx_shoptify_customers_blacklist ON shoptify_customers(is_blacklisted);

CREATE TABLE IF NOT EXISTS shoptify_payouts (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    shopify_payout_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    status TEXT NOT NULL DEFAULT 'SCHEDULED',
    payout_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_shoptify_payouts_status CHECK (status in ('SCHEDULED', 'IN_TRANSIT', 'PAID', 'FAILED')),
    CONSTRAINT uq_shoptify_payouts_store_shopify UNIQUE (store_id, shopify_payout_id)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_payouts_status ON shoptify_payouts(store_id, status);

CREATE TABLE IF NOT EXISTS shoptify_order_expenses (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES shoptify_orders(id) ON DELETE CASCADE,
    revenue INTEGER NOT NULL,
    cogs INTEGER NOT NULL DEFAULT 0,
    shipping INTEGER NOT NULL DEFAULT 0,
    gateway_fee INTEGER NOT NULL DEFAULT 0,
    ad_spend INTEGER NOT NULL DEFAULT 0,
    net_profit INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_order_expenses_order UNIQUE (order_id)
);

CREATE TABLE IF NOT EXISTS shoptify_order_line_items (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES shoptify_orders(id) ON DELETE CASCADE,
    shopify_line_item_id TEXT NOT NULL,
    title TEXT NOT NULL,
    sku TEXT,
    quantity INTEGER NOT NULL DEFAULT 0,
    price INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_order_line_items UNIQUE (order_id, shopify_line_item_id)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_order_line_items_sku ON shoptify_order_line_items(sku);

CREATE TABLE IF NOT EXISTS shoptify_order_discounts (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES shoptify_orders(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    type TEXT,
    amount INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_order_discounts UNIQUE (order_id, code)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_order_discounts_code ON shoptify_order_discounts(code);

CREATE TABLE IF NOT EXISTS shoptify_abandoned_checkouts (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    shopify_checkout_id TEXT NOT NULL,
    name TEXT,
    total INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD',
    recovery_url TEXT,
    shopify_created_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_abandoned_checkouts UNIQUE (store_id, shopify_checkout_id)
);
CREATE INDEX IF NOT EXISTS idx_shoptify_abandoned_checkouts_created ON shoptify_abandoned_checkouts(created_at);

CREATE TABLE IF NOT EXISTS shoptify_automation_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    store_id TEXT REFERENCES shoptify_stores(id) ON DELETE CASCADE,
    trigger_event TEXT NOT NULL,
    conditions TEXT,
    actions TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_shoptify_rules_trigger CHECK (trigger_event in ('ORDER_CREATED', 'ORDER_UPDATED', 'ORDER_EXCEPTION', 'STOCK_LOW', 'REFUND_CREATED', 'PAYOUT_FAILED'))
);
CREATE INDEX IF NOT EXISTS idx_shoptify_rules_trigger ON shoptify_automation_rules(trigger_event, is_active);

CREATE TABLE IF NOT EXISTS shoptify_automation_log (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL REFERENCES shoptify_automation_rules(id) ON DELETE CASCADE,
    event_key TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    action_results TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shoptify_automation_log_event UNIQUE (rule_id, event_key)
);

CREATE TABLE IF NOT EXISTS shopify_webhook_dedup (
    id TEXT PRIMARY KEY,
    received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_shopify_webhook_dedup_received_at ON shopify_webhook_dedup(received_at);

-- -----------------------------------------------------------------------------
-- 12. INDEXES
-- -----------------------------------------------------------------------------

-- Organization & identity
CREATE INDEX IF NOT EXISTS idx_departments_parent     ON departments(parent_id);
CREATE INDEX IF NOT EXISTS idx_departments_manager    ON departments(manager_id);
CREATE INDEX IF NOT EXISTS idx_departments_type       ON departments(department_type);
CREATE INDEX IF NOT EXISTS idx_users_department       ON users(department_id);
CREATE INDEX IF NOT EXISTS idx_users_active           ON users(is_active);

-- RBAC & audit
CREATE INDEX IF NOT EXISTS idx_permissions_module        ON permissions(module_code);
CREATE INDEX IF NOT EXISTS idx_user_roles_role           ON user_roles(role_id);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission ON role_permissions(permission_id);
CREATE INDEX IF NOT EXISTS idx_audit_user                ON system_audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_resource            ON system_audit_logs(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_audit_created             ON system_audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_module              ON system_audit_logs(module_code);
CREATE INDEX IF NOT EXISTS idx_audit_module_created      ON system_audit_logs(module_code, created_at);

-- Jobs
CREATE INDEX IF NOT EXISTS idx_projects_department    ON projects(department_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project          ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_state            ON tasks(state);
CREATE INDEX IF NOT EXISTS idx_tasks_state_position   ON tasks(state, board_position);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned         ON tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_tasks_created_by       ON tasks(created_by);
CREATE INDEX IF NOT EXISTS idx_tasks_department       ON tasks(department_id);
CREATE INDEX IF NOT EXISTS idx_tasks_end_date         ON tasks(end_date);
CREATE INDEX IF NOT EXISTS idx_task_transitions_task  ON task_state_transitions(task_id);
CREATE INDEX IF NOT EXISTS idx_task_transitions_state ON task_state_transitions(to_state);
CREATE INDEX IF NOT EXISTS idx_task_progress_task     ON task_progress_logs(task_id);
CREATE INDEX IF NOT EXISTS idx_task_progress_user     ON task_progress_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_task_requests_task     ON task_requests(task_id);
CREATE INDEX IF NOT EXISTS idx_task_requests_status   ON task_requests(status);
CREATE INDEX IF NOT EXISTS idx_attachments_owner      ON attachments(owner_type, owner_id);

-- Planning & leave funds
CREATE INDEX IF NOT EXISTS idx_leave_requests_user     ON leave_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status   ON leave_requests(status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_code     ON leave_requests(leave_code);
CREATE INDEX IF NOT EXISTS idx_attendance_leave_code   ON attendance_records(leave_code);
CREATE INDEX IF NOT EXISTS idx_leave_balance_user      ON leave_balance_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_leave_balance_code      ON leave_balance_entries(leave_code);
CREATE INDEX IF NOT EXISTS idx_leave_balance_period    ON leave_balance_entries(period_year);
CREATE INDEX IF NOT EXISTS idx_overtime_user_date      ON overtime_records(user_id, work_date);

-- Performance
CREATE INDEX IF NOT EXISTS idx_kpi_events_user_period ON kpi_score_events(user_id, period_year, period_month);
CREATE INDEX IF NOT EXISTS idx_kpi_events_rule        ON kpi_score_events(rule_code);
CREATE INDEX IF NOT EXISTS idx_kpi_summary_period     ON kpi_monthly_summaries(period_year, period_month);

-- Platform
CREATE INDEX IF NOT EXISTS idx_app_settings_module    ON app_settings(module_code);
CREATE INDEX IF NOT EXISTS idx_notifications_status   ON notifications(status);
CREATE INDEX IF NOT EXISTS idx_notifications_related  ON notifications(related_type, related_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created  ON notifications(created_at);

-- -----------------------------------------------------------------------------
-- 13. updated_at TRIGGERS
-- -----------------------------------------------------------------------------

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'departments', 'users', 'roles', 'permissions', 'modules',
        'ticket_states', 'leave_codes', 'projects', 'tasks', 'task_requests',
        'leave_requests', 'attendance_records', 'overtime_records',
        'kpi_point_rules', 'kpi_monthly_summaries', 'app_settings', 'notifications',
        'session', 'account', 'verification', 'telegram_webhook_config', 'telegram_bot_settings', 'telegram_links', 'telegram_ai_models', 'telegram_ai_usage', 'telegram_user_prefs', 'telegram_language_prefs', 'telegram_accounts', 'shoptify_sessions', 'shoptify_stores', 'shoptify_orders', 'shoptify_fulfillments', 'shoptify_refunds', 'shoptify_products', 'shoptify_variants', 'shoptify_customers', 'shoptify_payouts', 'shoptify_order_expenses', 'shoptify_abandoned_checkouts', 'shoptify_automation_rules', 'auth_attempts'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_updated_at ON %1$I', t);
        EXECUTE format(
            'CREATE TRIGGER trg_%1$s_updated_at BEFORE UPDATE ON %1$I '
            'FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t);
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 14. SEED DATA (idempotent)
-- -----------------------------------------------------------------------------

-- Ticket state codes + identifying colors
INSERT INTO ticket_states (code, name, color, description, is_terminal, sort_order) VALUES
    ('REQ',     'Requested',  'White',         'Newly allocated ticket, or not confirmed/planned before 08:30.', FALSE, 1),
    ('ACT',     'Active',     'Yellow',        'Accepted and in progress.',                                        FALSE, 2),
    ('PEN',     'Pending',    'Blue',          'Complete pressed, or multi-day task at 100% with report submitted.', FALSE, 3),
    ('APP',     'Approved',   'Green',         'Approved by Manager/HR; progress accepted.',                        TRUE,  4),
    ('REJ',     'Rejected',   'Orange',        'Rejected by Manager/HR; progress returned for revision.',           FALSE, 5),
    ('CAN',     'Cancelled',  'Red',           'Cancelled by the Employee or Manager (reason mandatory).',          TRUE,  6),
    ('OVERDUE', 'Overdue',    'Red (Warning)', 'Past the hourly/daily/multi-day deadline.',                         FALSE, 7)
ON CONFLICT (code) DO NOTHING;

-- Leave / time-off codes + payroll & timekeeping rules
INSERT INTO leave_codes (code, name, category, is_paid, payroll_rule, deducts_wage, is_penalty, is_balance_tracked, sort_order) VALUES
    ('AL',   'Annual Leave',                          'PAID',      TRUE,  '100% paid',                                                          FALSE, FALSE, TRUE,  1),
    ('UAL',  'Unapproved / Unpaid Annual Leave',      'UNPAID',    FALSE, 'Deduct 100% of the daily wage + KPI point deduction',                TRUE,  TRUE,  FALSE, 2),
    ('SL',   'Sick Leave',                            'INSURANCE', TRUE,  'Social insurance regime / sick pay',                                 FALSE, FALSE, FALSE, 3),
    ('USL',  'Unexcused / Unpaid Sick Leave',         'UNPAID',    FALSE, 'Deduct 100% of the daily wage + KPI point deduction',                TRUE,  TRUE,  FALSE, 4),
    ('PL',   'Personal Leave',                        'PAID',      TRUE,  '100% paid under the Labor Law',                                      FALSE, FALSE, FALSE, 5),
    ('ML',   'Medical / Maternity Leave',             'INSURANCE', TRUE,  'Social insurance regime for maternity/medical',                      FALSE, FALSE, FALSE, 6),
    ('CL',   'Compassionate Leave',                   'SPECIAL',   TRUE,  'Paid or unpaid depending on policy',                                 FALSE, FALSE, FALSE, 7),
    ('EL',   'Emergency Leave',                       'SPECIAL',   TRUE,  'Prioritized for supplementary approval afterward',                   FALSE, FALSE, FALSE, 8),
    ('LWP',  'Leave Without Pay',                     'UNPAID',    FALSE, 'No daily wage, no penalty',                                          FALSE, FALSE, FALSE, 9),
    ('TOIL', 'Time Off In Lieu',                      'PAID',      TRUE,  '100% paid (deducted from the OT hours fund)',                        FALSE, FALSE, TRUE, 10),
    ('VTO',  'Voluntary Time Off',                    'UNPAID',    FALSE, 'Unpaid / support depending on policy',                               FALSE, FALSE, FALSE, 11)
ON CONFLICT (code) DO NOTHING;

-- App modules (extension point: register future apps here)
INSERT INTO modules (code, name, description, sort_order) VALUES
    ('jobs',        'Jobs & Projects',      'Task assignment, progress and acceptance.',        1),
    ('planning',    'Planning & Attendance','Matrix calendar, attendance and leave.',           2),
    ('performance', 'Performance & Audit',  'Deterministic KPI scoring and audit tables.',      3),
    ('settings',    'Settings & IAM',       'Authorization, organization and configuration.',   4),
    ('audit-log',   'Audit Log',            'Technical monitoring of system-wide and per-module activity.', 5),
    ('shoptify',    'Shoptify Commerce',    'Shopify stores, orders, catalog, finance and automation.',     6),
    ('bug-reports', 'Bug Reports',          'In-app error reports with evidence attachments.',              7)
ON CONFLICT (code) DO NOTHING;

-- Roles
INSERT INTO roles (code, name, description) VALUES
    ('SUPER_ADMIN', 'Super Admin',        'Full system administration.'),
    ('TECH_LEAD',   'Manager / Tech Lead','Management plus RBAC and webhook configuration.'),
    ('HR_MANAGER',  'HR Manager',         'Company-wide HR: users, leave, reports.'),
    ('DEPT_HEAD',   'Department Head',    'Department-scoped management.'),
    ('EMPLOYEE',    'Employee',           'Personal workspace only.')
ON CONFLICT (code) DO NOTHING;

-- Permissions (one per documented function family, grouped by module).
-- Every protected operation names exactly one of these codes; this matrix is
-- enforced per request, so an adjustment made in Settings applies without a
-- deployment, and per-user overrides (user_permissions) layer on top of it.
INSERT INTO permissions (code, module_code, description) VALUES
    ('jobs.ticket.create',            'jobs',        'Create / allocate a ticket (REQ).'),
    ('jobs.ticket.view',              'jobs',        'Read the ticket board and work queue.'),
    ('jobs.ticket.accept_report',     'jobs',        'Accept a task (ACT) and report (PEN).'),
    ('jobs.ticket.approve_return',    'jobs',        'Approve (APP) or return (REJ) a report.'),
    ('jobs.ticket.cancel',            'jobs',        'Cancel a ticket (CAN).'),
    ('jobs.ticket.reschedule',        'jobs',        'Move a ticket''s dates on the schedule board.'),
    ('jobs.ticket.request_extension', 'jobs',        'Request an extension or explain a late submission.'),
    ('jobs.ticket.print_export',      'jobs',        'Print ticket slips / export task data.'),
    ('jobs.project.view',             'jobs',        'Read the project registry.'),
    ('jobs.ticket.manage',            'jobs',        'Edit, delete, duplicate, or import tickets.'),
    ('planning.calendar.view',        'planning',    'View the attendance matrix calendar.'),
    ('planning.leave.register',       'planning',    'Register a leave request.'),
    ('planning.leave.approve',        'planning',    'Approve leave requests / work.'),
    ('planning.leave.assign_penalty', 'planning',    'Assign penalty leave codes (UAL, USL).'),
    ('planning.print_export',         'planning',    'Print leave requests / export attendance data.'),
    ('performance.kpi.view_personal', 'performance', 'View the personal KPI dashboard.'),
    ('performance.audit.level3_view', 'performance', 'View Audit Level 3 (employees in a department).'),
    ('performance.audit.level1_2_view','performance','View Audit Levels 1 & 2 (company / department).'),
    ('performance.print_export',      'performance', 'Print / export KPI and audit reports.'),
    ('performance.violation.create',  'performance', 'File a violation ticket against an employee.'),
    ('performance.violation.approve', 'performance', 'Confirm or reject a violation ticket.'),
    ('settings.users.manage',         'settings',    'Manage accounts (create/edit/reset/lock).'),
    ('settings.rbac.manage',          'settings',    'Manage RBAC authorization.'),
    ('settings.webhook.manage',       'settings',    'Manage the Telegram webhook configuration.'),
    ('settings.telegram.manage',      'settings',    'Manage Telegram bot settings, AI models, and viewer links.'),
    ('settings.org.manage',           'settings',    'Manage the org structure and application settings.'),
    ('settings.department.view',      'settings',    'Read the department / division registry.'),
    ('settings.notifications.manage', 'settings',    'Administer system notifications.'),
    ('auditlog.view',                 'audit-log',   'View the system-wide activity stream.'),
    ('auditlog.module.view',          'audit-log',   'View per-module activity.'),
    ('auditlog.export',               'audit-log',   'Export filtered audit events.'),
    ('shoptify.store.manage',         'shoptify',    'Connect / deactivate Shopify stores.'),
    ('shoptify.order.view',           'shoptify',    'View orders and order detail across stores.'),
    ('shoptify.order.manage',         'shoptify',    'Flag order exceptions and edit internal annotations.'),
    ('shoptify.fulfillment.create',   'shoptify',    'Fulfill orders in bulk with tracking details.'),
    ('shoptify.catalog.manage',       'shoptify',    'Sync catalog and update inventory / prices in bulk.'),
    ('shoptify.customer.manage',      'shoptify',    'Manage customer blacklist / high-risk flags.'),
    ('shoptify.finance.manage',       'shoptify',    'Record payouts and per-order expense components.'),
    ('shoptify.automation.manage',    'shoptify',    'Create / edit automation rules.'),
    ('shoptify.export',               'shoptify',    'Export order and catalog listings.'),
    ('bug-reports.report.create',     'bug-reports', 'File an error report with its evidence.'),
    ('bug-reports.review.read',       'bug-reports', 'Read every filed error report (review history).'),
    ('bug-reports.review.claim',      'bug-reports', 'Claim a report for fixing (IN_PROGRESS).'),
    ('bug-reports.review.resolve',    'bug-reports', 'Resolve a report with its fix record (FIXED).')
ON CONFLICT (code) DO NOTHING;

-- KPI point rules (documented bonus / penalty values)
INSERT INTO kpi_point_rules (code, event, points, description, sort_order) VALUES
    ('KPI_ON_TIME_TICKET',      'on_time_ticket',       10,  '+10 per on-time ticket (APP).',                        1),
    ('KPI_ON_TIME_URGENT',      'on_time_urgent_ticket',20,  '+20 per on-time urgent ticket (APP).',                 2),
    ('KPI_FIRST_TIME_APPROVAL', 'first_time_approval',  5,   '+5 per instance approved immediately without edits.',   3),
    ('KPI_PERFECT_ATTENDANCE',  'perfect_attendance',   50,  '+50 per month of excellent attendance.',                4),
    ('KPI_OVERDUE_TICKET',      'overdue_ticket',       -15, '-15 per overdue ticket (OVERDUE).',                     5),
    ('KPI_RETURNED_TICKET',     'returned_ticket',      -5,  '-5 per instance returned (REJ).',                       6),
    ('KPI_EXTENSION_REQUEST',   'extension_request',    -2,  '-2 per extension request.',                             7),
    ('KPI_UNAPPROVED_LEAVE',    'unapproved_leave',     -10, '-10 per late/early instance or unapproved leave (UAL/USL).', 8),
    ('KPI_VIOLATION_TICKET',    'violation_ticket',     -10, '-10 per confirmed violation ticket against the employee.',   9)
ON CONFLICT (code) DO NOTHING;

-- Role -> permission grants derived from the documented permission matrix.
-- This matrix is the enforced default: authorization decisions follow it,
-- so an adjustment made in Settings applies without a deployment. The
-- per-user overrides (user_permissions) layer on top of it.
--
-- Reviewed default matrix (code prefixes; every catalog code of a module
-- family is implied unless the row says otherwise):
--   SUPER_ADMIN  the whole catalog.
--   TECH_LEAD    everything except account management (settings.users.manage),
--                penalty-leave assignment (planning.leave.assign_penalty),
--                and the violation-ticket powers.
--   HR_MANAGER   every app function; in Settings the user directory only —
--                no RBAC/webhook/bot configuration, no audit log, no
--                commerce, and no bug-report review (filing stays open).
--   DEPT_HEAD    department-scoped app functions plus the org read; review
--                is reserved to the technical roles.
--   EMPLOYEE     the personal workspace: read the board, accept/report/cancel/
--                reschedule own tickets, register leave, personal KPI, file
--                bug reports.
INSERT INTO role_permissions (id, role_id, permission_id)
SELECT gen_random_uuid()::text, r.id, p.id
FROM roles r
JOIN permissions p ON TRUE
WHERE
    -- Super Admin: everything
    (r.code = 'SUPER_ADMIN')
    -- Manager / Tech Lead: everything except account management, the
    -- violation-ticket powers, and penalty-leave assignment — those belong
    -- to HR and Super Admin
    OR (r.code = 'TECH_LEAD' AND p.code NOT IN (
        'settings.users.manage',
        'planning.leave.assign_penalty',
        'performance.violation.create',
        'performance.violation.approve'))
    -- HR Manager: all app functions; user directory only in Settings —
    -- no RBAC, webhook, or bot configuration, no audit log, no commerce,
    -- and no bug-report review (filing stays open to every role).
    OR (r.code = 'HR_MANAGER'
        AND p.code NOT IN ('settings.rbac.manage', 'settings.webhook.manage', 'settings.telegram.manage')
        AND p.module_code NOT IN ('audit-log', 'shoptify')
        AND p.code NOT LIKE 'bug-reports.review.%')
    -- Department Head: department-scoped app functions; Settings hidden
    OR (r.code = 'DEPT_HEAD' AND p.code IN (
        'jobs.ticket.create', 'jobs.ticket.view', 'jobs.ticket.accept_report', 'jobs.ticket.approve_return',
        'jobs.ticket.cancel', 'jobs.ticket.reschedule', 'jobs.ticket.request_extension', 'jobs.ticket.print_export',
        'jobs.project.view', 'jobs.ticket.manage',
        'planning.calendar.view', 'planning.leave.register', 'planning.leave.approve',
        'planning.print_export',
        'performance.kpi.view_personal', 'performance.audit.level3_view',
        'performance.print_export',
        'performance.violation.create',
        'bug-reports.report.create',
        'settings.department.view'))
    -- Employee: personal workspace only — own-ticket actions include
    -- cancelling one's own ticket (every role) and filing bug reports.
    OR (r.code = 'EMPLOYEE' AND p.code IN (
        'jobs.ticket.view', 'jobs.ticket.accept_report', 'jobs.ticket.cancel', 'jobs.ticket.reschedule',
        'jobs.ticket.request_extension', 'jobs.ticket.print_export',
        'planning.calendar.view', 'planning.leave.register', 'planning.print_export',
        'performance.kpi.view_personal', 'performance.print_export',
        'bug-reports.report.create'))
ON CONFLICT DO NOTHING;

-- =============================================================================
-- END OF OPTIMIZED SCHEMA
-- =============================================================================
