# DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md

> ER-diagram view of [`DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`](./DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql). Every diagram is **Mermaid `erDiagram`** and renders in Markdown viewers (e.g. GitHub).

> **Legend.** Each entity is a table; each attribute is a column with a single-token type (the first word of the SQL type). `PK` marks a primary key, `FK` a foreign key. Composite keys mark each key column `PK`. Relationship lines read `PARENT ||--o{ CHILD : "fk_column"`: `||` = exactly one parent, `o{` = zero-or-many children, `|{` = one-or-many children (a `NOT NULL` foreign key). Each diagram carries a `*Source:*` line naming the SQL it derives from. Names match the DDL exactly.

**Diagram index**

1. [Full ER Diagram](#1-full-er-diagram)
2. [Code Registries](#2-code-registries)
3. [Organization & Identity](#3-organization--identity)
4. [RBAC & Audit](#4-rbac--audit)
5. [Jobs & Projects](#5-jobs--projects)
6. [Planning, Attendance & Leave Funds](#6-planning-attendance--leave-funds)
7. [Performance & KPI](#7-performance--kpi)
8. [Platform Settings & Notifications](#8-platform-settings--notifications)
9. [Telegram Module](#9-telegram-module)
10. [Shopify Commerce](#10-shopify-commerce)

---

## 1. Full ER Diagram

All 61 tables of the optimized schema.

```mermaid
erDiagram
    ticket_states {
        varchar code PK
        varchar name
        varchar color
        text description
        boolean is_terminal
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    leave_codes {
        varchar code PK
        varchar name
        varchar category
        boolean is_paid
        text payroll_rule
        boolean deducts_wage
        boolean is_penalty
        boolean is_balance_tracked
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    modules {
        varchar code PK
        varchar name
        text description
        boolean is_enabled
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    departments {
        uuid id PK
        varchar code
        varchar name
        department_type_enum department_type
        uuid parent_id FK
        uuid, manager_id FK
        boolean auto_forking_enabled
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    users {
        uuid id PK
        varchar user_code
        varchar full_name
        varchar email
        varchar password_hash
        uuid department_id FK
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    roles {
        uuid id PK
        varchar code
        varchar name
        text description
        boolean is_system
        varchar(20), data_scope
        timestamptz created_at
        timestamptz updated_at
    }

    permissions {
        uuid id PK
        varchar code
        varchar module_code FK
        text description
        timestamptz created_at
        timestamptz updated_at
    }

    user_roles {
        text id PK
        uuid user_id FK
        uuid role_id FK
        timestamptz assigned_at
    }

    role_permissions {
        text id PK
        uuid role_id FK
        uuid permission_id FK
        timestamptz granted_at
    }

    user_permissions {
        uuid id PK
        uuid user_id PK, FK
        uuid permission_id PK, FK
        varchar effect
        uuid set_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    system_audit_logs {
        uuid id PK
        uuid user_id FK
        varchar module_code FK
        varchar action
        varchar resource_type
        varchar resource_id
        jsonb old_data
        jsonb new_data
        inet ip_address
        text user_agent
        timestamptz created_at
    }

    projects {
        uuid id PK
        varchar code
        varchar name
        text description
        uuid department_id FK
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    tasks {
        uuid id PK
        varchar task_code
        varchar title
        text description
        uuid project_id FK
        task_type_enum task_type
        priority_enum priority
        varchar state FK
        uuid created_by FK
        uuid assigned_to FK
        uuid department_id FK
        timestamptz start_date
        timestamptz, end_date
        timestamptz, extended_deadline
        smallint progress_percentage
        smallint planned_stage_count
        boolean is_urgent_hourly
        boolean is_extension_requested
        boolean is_overdue
        boolean is_late_submission
        uuid approved_by FK
        timestamptz approved_at
        uuid reviewed_by FK
        timestamptz reviewed_at
        double board_position
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    task_state_transitions {
        uuid id PK
        uuid task_id FK
        varchar from_state FK
        varchar to_state FK
        uuid actor_id FK
        text reason
        timestamptz created_at
    }

    task_progress_logs {
        uuid id PK
        uuid task_id FK
        uuid user_id FK
        smallint previous_percentage
        smallint new_percentage
        text log_comment
        boolean is_verified_by_manager
        timestamptz created_at
    }

    task_requests {
        uuid id PK
        uuid task_id FK
        uuid user_id FK
        task_request_type_enum request_type
        timestamptz requested_deadline
        text reason
        approval_status_enum status
        uuid reviewed_by FK
        text review_comment
        timestamptz reviewed_at
        timestamptz created_at
        timestamptz updated_at
    }

    attachments {
        uuid id PK
        varchar owner_type
        uuid owner_id
        text url
        varchar file_name
        varchar mime_type
        bigint, size_bytes
        uuid uploaded_by FK
        timestamptz created_at
    }

    task_completion_requests {
        uuid id PK
        uuid task_id FK
        uuid requested_by FK
        varchar scope
        varchar title
        text description
        smallint declared_progress
        smallint planned_stage_count
        varchar state FK
        uuid decided_by FK
        timestamptz decided_at
        text, decision_reason
        timestamptz created_at
        timestamptz updated_at
    }

    leave_requests {
        uuid id PK
        uuid user_id FK
        varchar leave_code FK
        date start_date
        date end_date
        numeric total_days
        text reason
        uuid handover_user_id FK
        approval_status_enum status
        uuid approved_by FK
        timestamptz approved_at
        timestamptz created_at
        timestamptz updated_at
    }

    attendance_records {
        uuid id PK
        uuid user_id FK
        date work_date
        boolean is_late
        boolean is_early_leave
        varchar leave_code FK
        numeric working_hours
        text note
        timestamptz created_at
        timestamptz updated_at
    }

    leave_balance_entries {
        uuid id PK
        uuid user_id FK
        varchar leave_code FK
        leave_entry_type_enum entry_type
        numeric delta_days
        smallint period_year
        varchar(40), reference_type
        uuid reference_id
        text note
        uuid created_by FK
        timestamptz created_at
    }

    overtime_records {
        uuid id PK
        uuid user_id FK
        date work_date
        numeric hours
        boolean is_approved
        uuid approved_by FK
        timestamptz approved_at
        text note
        timestamptz created_at
        timestamptz updated_at
    }

    kpi_point_rules {
        varchar code PK
        varchar event
        smallint points
        text description
        boolean is_active
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    kpi_score_events {
        uuid id PK
        uuid user_id FK
        uuid task_id FK
        varchar rule_code FK
        smallint points
        smallint period_year
        smallint period_month
        timestamptz occurred_at
        text note
    }

    kpi_monthly_summaries {
        uuid id PK
        uuid user_id FK
        smallint period_month
        smallint period_year
        int total_tasks_assigned
        int completed_on_time
        int completed_urgent_on_time
        int approved_first_time
        int overdue_tasks
        int rejected_tasks
        int extension_requests_count
        numeric attendance_rate
        int perfect_attendance_bonus
        int unapproved_leave_count
        int late_early_count
        int total_kpi_score
        boolean bonus_forfeited
        timestamptz created_at
        timestamptz updated_at
    }

    violation_tickets {
        uuid id PK
        varchar code
        uuid user_id FK
        uuid department_id FK
        uuid issued_by FK
        varchar state
        uuid confirmed_by FK
        timestamptz confirmed_at
        uuid rejected_by FK
        timestamptz rejected_at
        text decision_reason
        timestamptz created_at
        timestamptz updated_at
    }

    app_settings {
        uuid id PK
        varchar module_code FK
        varchar key
        jsonb value
        boolean is_secret
        text description
        timestamptz created_at
        timestamptz updated_at
    }

    notifications {
        uuid id PK
        varchar channel
        varchar template
        varchar recipient
        jsonb payload
        notification_status_enum status
        smallint attempts
        varchar related_type
        uuid related_id
        text error_message
        timestamptz sent_at
        timestamptz created_at
        timestamptz updated_at
    }

    session {
        text id PK
        timestamptz expires_at
        text token
        timestamptz created_at
        timestamptz updated_at
        text ip_address
        text user_agent
        text user_id FK
    }

    account {
        text id PK
        text account_id
        text provider_id
        text user_id FK
        text access_token
        text refresh_token
        text id_token
        timestamptz access_token_expires_at
        timestamptz refresh_token_expires_at
        text scope
        text password
        timestamptz created_at
        timestamptz updated_at
    }

    verification {
        text id PK
        text identifier
        text value
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    auth_attempts {
        text id PK
        text identity
        text ip_address
        integer failure_count
        timestamptz first_failure_at
        timestamptz last_attempt_at
        timestamptz locked_until
        timestamptz created_at
        timestamptz updated_at
    }

    department_permissions {
        text id PK
        text department_id FK
        text permission_id FK
        timestamptz granted_at
    }

    user_notifications {
        text id PK
        text user_id FK
        text template
        text payload
        text related_type
        text related_id
        timestamptz read_at
        timestamptz created_at
    }

    export_artifacts {
        text id PK
        text user_id FK
        text file_name
        text mime_type
        text format
        text storage_path
        integer byte_size
        timestamptz created_at
    }

    bug_reports {
        text id PK
        text reporter_id FK
        text title
        text location
        text state
        text claimed_by FK
        timestamptz claimed_at
        text fixed_title
        text fixed_content
        text resolved_by FK
        timestamptz resolved_at
        timestamptz created_at
    }

    telegram_webhook_config {
        text id PK
        text bot_token
        text alert_group_chat_id
        text webhook_url
        boolean is_enabled
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_bot_settings {
        text id PK
        text bot_token
        boolean is_enabled
        text ai_base_url
        text ai_api_key
        text ai_default_model
        boolean push_alerts_enabled
        text ai_bot_token
        boolean ai_bot_enabled
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_links {
        text id PK
        text telegram_user_id
        text user_id FK
        text telegram_chat_id
        text telegram_username
        boolean is_active
        timestamptz last_seen_at
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_link_codes {
        text code_hash PK
        text user_id FK
        timestamptz expires_at
        timestamptz consumed_at
        timestamptz created_at
    }

    telegram_ai_models {
        text model_id PK
        text display_name
        timestamptz fetched_at
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_ai_usage {
        text user_id PK, FK
        timestamptz window_start
        integer query_count
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_user_prefs {
        text user_id PK, FK
        text selected_model
        timestamptz updated_at
    }

    telegram_language_prefs {
        text telegram_user_id PK
        text language
        timestamptz updated_at
    }

    telegram_accounts {
        text id PK
        text user_id FK
        text telegram_user_id
        text phone_number
        text username
        text first_name
        text last_name
        text avatar_url
        text encrypted_session
        text session_iv
        text session_auth_tag
        text device_fingerprint
        integer web_slot
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_sessions {
        text id PK
        text shop
        text state
        boolean is_online
        text scope
        timestamptz expires
        text access_token
        bigint user_id
        text first_name
        text last_name
        text email
        boolean account_owner
        text locale
        boolean collaborator
        boolean email_verified
        text refresh_token
        timestamptz refresh_token_expires
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_stores {
        text id PK
        text name
        text shop_domain
        text access_token
        text webhook_secret
        text scopes
        text iana_timezone
        text country_code
        text primary_domain
        text contact_email
        text plan_name
        timestamptz profile_synced_at
        text webhook_health
        text[] managed_groups
        text currency
        boolean is_active
        timestamptz last_sync_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_orders {
        text id PK
        text store_id FK
        text shopify_order_id
        text order_number
        text customer_email
        text customer_phone
        text shipping_address
        text financial_status
        text fulfillment_status
        text order_status
        text payment_status
        text return_status
        integer total_price
        text currency
        text presentment_currency
        integer presentment_total
        timestamptz cancelled_at
        timestamptz closed_at
        text tags
        text note
        boolean has_exception
        text exception_reason
        timestamptz shopify_created_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_fulfillments {
        text id PK
        text order_id FK
        text shopify_fulfillment_id
        text tracking_company
        text tracking_number
        text tracking_url
        text shipment_status
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_refunds {
        text id PK
        text order_id FK
        text shopify_refund_id
        integer amount
        text currency
        text reason
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_products {
        text id PK
        text store_id FK
        text shopify_product_id
        text title
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_variants {
        text id PK
        text product_id FK
        text store_id FK
        text shopify_variant_id
        text sku
        text master_sku
        integer price
        integer cost_of_goods
        integer available_quantity
        integer min_stock_level
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_customers {
        text id PK
        text email
        text phone
        text display_name
        text locale
        text state
        timestamptz last_order_at
        integer total_orders_count
        integer total_spent
        boolean is_blacklisted
        boolean is_high_risk
        text notes
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_payouts {
        text id PK
        text store_id FK
        text shopify_payout_id
        integer amount
        text currency
        text status
        timestamptz payout_date
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_order_expenses {
        text id PK
        text order_id FK
        integer revenue
        integer cogs
        integer shipping
        integer gateway_fee
        integer ad_spend
        integer net_profit
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_order_line_items {
        text id PK
        text order_id FK
        text shopify_line_item_id
        text title
        text sku
        integer quantity
        integer price
        timestamptz created_at
    }

    shoptify_order_discounts {
        text id PK
        text order_id FK
        text code
        text type
        integer amount
        timestamptz created_at
    }

    shoptify_abandoned_checkouts {
        text id PK
        text store_id FK
        text shopify_checkout_id
        text name
        integer total
        text currency
        text recovery_url
        timestamptz shopify_created_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_automation_rules {
        text id PK
        text name
        text store_id FK
        text trigger_event
        text conditions
        text actions
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_automation_log {
        text id PK
        text rule_id FK
        text event_key
        text target_type
        text target_id
        text action_results
        timestamptz created_at
    }

    shopify_webhook_dedup {
        text id PK
        timestamptz received_at
    }

    departments ||--o{ departments : "parent_id"
    users ||--o{ departments : "manager_id"
    departments ||--|{ users : "department_id"
    modules ||--|{ permissions : "module_code"
    users ||--|{ user_roles : "user_id"
    roles ||--|{ user_roles : "role_id"
    roles ||--|{ role_permissions : "role_id"
    permissions ||--|{ role_permissions : "permission_id"
    users ||--|{ user_permissions : "user_id"
    permissions ||--|{ user_permissions : "permission_id"
    users ||--o{ user_permissions : "set_by"
    users ||--o{ system_audit_logs : "user_id"
    modules ||--o{ system_audit_logs : "module_code"
    departments ||--o{ projects : "department_id"
    projects ||--o{ tasks : "project_id"
    ticket_states ||--|{ tasks : "state"
    users ||--o{ tasks : "created_by"
    users ||--o{ tasks : "assigned_to"
    departments ||--o{ tasks : "department_id"
    users ||--o{ tasks : "approved_by"
    users ||--o{ tasks : "reviewed_by"
    tasks ||--|{ task_state_transitions : "task_id"
    ticket_states ||--o{ task_state_transitions : "from_state"
    ticket_states ||--|{ task_state_transitions : "to_state"
    users ||--o{ task_state_transitions : "actor_id"
    tasks ||--|{ task_progress_logs : "task_id"
    users ||--|{ task_progress_logs : "user_id"
    tasks ||--|{ task_requests : "task_id"
    users ||--|{ task_requests : "user_id"
    users ||--o{ task_requests : "reviewed_by"
    users ||--o{ attachments : "uploaded_by"
    tasks ||--|{ task_completion_requests : "task_id"
    users ||--|{ task_completion_requests : "requested_by"
    ticket_states ||--|{ task_completion_requests : "state"
    users ||--o{ task_completion_requests : "decided_by"
    users ||--|{ leave_requests : "user_id"
    leave_codes ||--|{ leave_requests : "leave_code"
    users ||--o{ leave_requests : "handover_user_id"
    users ||--o{ leave_requests : "approved_by"
    users ||--|{ attendance_records : "user_id"
    leave_codes ||--o{ attendance_records : "leave_code"
    users ||--|{ leave_balance_entries : "user_id"
    leave_codes ||--|{ leave_balance_entries : "leave_code"
    users ||--o{ leave_balance_entries : "created_by"
    users ||--|{ overtime_records : "user_id"
    users ||--o{ overtime_records : "approved_by"
    users ||--|{ kpi_score_events : "user_id"
    tasks ||--o{ kpi_score_events : "task_id"
    kpi_point_rules ||--|{ kpi_score_events : "rule_code"
    users ||--|{ kpi_monthly_summaries : "user_id"
    users ||--|{ violation_tickets : "user_id"
    departments ||--o{ violation_tickets : "department_id"
    users ||--|{ violation_tickets : "issued_by"
    users ||--o{ violation_tickets : "confirmed_by"
    users ||--o{ violation_tickets : "rejected_by"
    modules ||--|{ app_settings : "module_code"
    users ||--|{ session : "user_id"
    users ||--|{ account : "user_id"
    departments ||--|{ department_permissions : "department_id"
    permissions ||--|{ department_permissions : "permission_id"
    users ||--|{ user_notifications : "user_id"
    users ||--o{ export_artifacts : "user_id"
    users ||--|{ bug_reports : "reporter_id"
    users ||--o{ bug_reports : "claimed_by"
    users ||--o{ bug_reports : "resolved_by"
    users ||--|{ telegram_links : "user_id"
    users ||--|{ telegram_link_codes : "user_id"
    users ||--|{ telegram_ai_usage : "user_id"
    users ||--|{ telegram_user_prefs : "user_id"
    users ||--|{ telegram_accounts : "user_id"
    shoptify_stores ||--|{ shoptify_orders : "store_id"
    shoptify_orders ||--|{ shoptify_fulfillments : "order_id"
    shoptify_orders ||--|{ shoptify_refunds : "order_id"
    shoptify_stores ||--|{ shoptify_products : "store_id"
    shoptify_products ||--|{ shoptify_variants : "product_id"
    shoptify_stores ||--|{ shoptify_variants : "store_id"
    shoptify_stores ||--|{ shoptify_payouts : "store_id"
    shoptify_orders ||--|{ shoptify_order_expenses : "order_id"
    shoptify_orders ||--|{ shoptify_order_line_items : "order_id"
    shoptify_orders ||--|{ shoptify_order_discounts : "order_id"
    shoptify_stores ||--|{ shoptify_abandoned_checkouts : "store_id"
    shoptify_stores ||--o{ shoptify_automation_rules : "store_id"
    shoptify_automation_rules ||--|{ shoptify_automation_log : "rule_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — all table sections (1 enum types through 14 seed data).

---

## 2. Code Registries

Shared code tables other modules reference by code, not by surrogate key.

```mermaid
erDiagram
    ticket_states {
        varchar code PK
        varchar name
        varchar color
        text description
        boolean is_terminal
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    leave_codes {
        varchar code PK
        varchar name
        varchar category
        boolean is_paid
        text payroll_rule
        boolean deducts_wage
        boolean is_penalty
        boolean is_balance_tracked
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    modules {
        varchar code PK
        varchar name
        text description
        boolean is_enabled
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — sections 3 (Global code registries) and 4 (Modules registry). These registries have no foreign keys among themselves; they are referenced by the jobs, planning, performance, and platform tables.

---

## 3. Organization & Identity

Departments, user accounts, and the better-auth session/account tables.

```mermaid
erDiagram
    departments {
        uuid id PK
        varchar code
        varchar name
        department_type_enum department_type
        uuid parent_id FK
        uuid, manager_id FK
        boolean auto_forking_enabled
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    users {
        uuid id PK
        varchar user_code
        varchar full_name
        varchar email
        varchar password_hash
        uuid department_id FK
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    session {
        text id PK
        timestamptz expires_at
        text token
        timestamptz created_at
        timestamptz updated_at
        text ip_address
        text user_agent
        text user_id FK
    }

    account {
        text id PK
        text account_id
        text provider_id
        text user_id FK
        text access_token
        text refresh_token
        text id_token
        timestamptz access_token_expires_at
        timestamptz refresh_token_expires_at
        text scope
        text password
        timestamptz created_at
        timestamptz updated_at
    }

    verification {
        text id PK
        text identifier
        text value
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    auth_attempts {
        text id PK
        text identity
        text ip_address
        integer failure_count
        timestamptz first_failure_at
        timestamptz last_attempt_at
        timestamptz locked_until
        timestamptz created_at
        timestamptz updated_at
    }

    departments ||--o{ departments : "parent_id"
    users ||--o{ departments : "manager_id"
    departments ||--|{ users : "department_id"
    users ||--|{ session : "user_id"
    users ||--|{ account : "user_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 5 (Organization & identity) and section 11.1 (Better-auth identity & login attempts).

---

## 4. RBAC & Audit

Roles, permissions, their join tables, department grants, and the system audit log.

```mermaid
erDiagram
    roles {
        uuid id PK
        varchar code
        varchar name
        text description
        boolean is_system
        varchar(20), data_scope
        timestamptz created_at
        timestamptz updated_at
    }

    permissions {
        uuid id PK
        varchar code
        varchar module_code FK
        text description
        timestamptz created_at
        timestamptz updated_at
    }

    user_roles {
        text id PK
        uuid user_id FK
        uuid role_id FK
        timestamptz assigned_at
    }

    role_permissions {
        text id PK
        uuid role_id FK
        uuid permission_id FK
        timestamptz granted_at
    }

    department_permissions {
        text id PK
        text department_id FK
        text permission_id FK
        timestamptz granted_at
    }

    user_permissions {
        uuid id PK
        uuid user_id PK, FK
        uuid permission_id PK, FK
        varchar effect
        uuid set_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    system_audit_logs {
        uuid id PK
        uuid user_id FK
        varchar module_code FK
        varchar action
        varchar resource_type
        varchar resource_id
        jsonb old_data
        jsonb new_data
        inet ip_address
        text user_agent
        timestamptz created_at
    }

    modules {
        varchar code PK
    }

    users {
        uuid id PK
    }

    departments {
        uuid id PK
    }

    modules ||--|{ permissions : "module_code"
    users ||--|{ user_roles : "user_id"
    roles ||--|{ user_roles : "role_id"
    roles ||--|{ role_permissions : "role_id"
    permissions ||--|{ role_permissions : "permission_id"
    users ||--|{ user_permissions : "user_id"
    permissions ||--|{ user_permissions : "permission_id"
    users ||--o{ user_permissions : "set_by"
    users ||--o{ system_audit_logs : "user_id"
    modules ||--o{ system_audit_logs : "module_code"
    departments ||--|{ department_permissions : "department_id"
    permissions ||--|{ department_permissions : "permission_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 6 (RBAC & system audit). `modules`, `users`, and `departments` are shown as key-only cross-domain entities.

---

## 5. Jobs & Projects

Projects, tasks and their registries of requests, progress, completion, attachments and violations, plus bug reports.

```mermaid
erDiagram
    projects {
        uuid id PK
        varchar code
        varchar name
        text description
        uuid department_id FK
        boolean is_active
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    tasks {
        uuid id PK
        varchar task_code
        varchar title
        text description
        uuid project_id FK
        task_type_enum task_type
        priority_enum priority
        varchar state FK
        uuid created_by FK
        uuid assigned_to FK
        uuid department_id FK
        timestamptz start_date
        timestamptz, end_date
        timestamptz, extended_deadline
        smallint progress_percentage
        smallint planned_stage_count
        boolean is_urgent_hourly
        boolean is_extension_requested
        boolean is_overdue
        boolean is_late_submission
        uuid approved_by FK
        timestamptz approved_at
        uuid reviewed_by FK
        timestamptz reviewed_at
        double board_position
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    task_state_transitions {
        uuid id PK
        uuid task_id FK
        varchar from_state FK
        varchar to_state FK
        uuid actor_id FK
        text reason
        timestamptz created_at
    }

    task_progress_logs {
        uuid id PK
        uuid task_id FK
        uuid user_id FK
        smallint previous_percentage
        smallint new_percentage
        text log_comment
        boolean is_verified_by_manager
        timestamptz created_at
    }

    task_requests {
        uuid id PK
        uuid task_id FK
        uuid user_id FK
        task_request_type_enum request_type
        timestamptz requested_deadline
        text reason
        approval_status_enum status
        uuid reviewed_by FK
        text review_comment
        timestamptz reviewed_at
        timestamptz created_at
        timestamptz updated_at
    }

    task_completion_requests {
        uuid id PK
        uuid task_id FK
        uuid requested_by FK
        varchar scope
        varchar title
        text description
        smallint declared_progress
        smallint planned_stage_count
        varchar state FK
        uuid decided_by FK
        timestamptz decided_at
        text, decision_reason
        timestamptz created_at
        timestamptz updated_at
    }

    attachments {
        uuid id PK
        varchar owner_type
        uuid owner_id
        text url
        varchar file_name
        varchar mime_type
        bigint, size_bytes
        uuid uploaded_by FK
        timestamptz created_at
    }

    violation_tickets {
        uuid id PK
        varchar code
        uuid user_id FK
        uuid department_id FK
        uuid issued_by FK
        varchar state
        uuid confirmed_by FK
        timestamptz confirmed_at
        uuid rejected_by FK
        timestamptz rejected_at
        text decision_reason
        timestamptz created_at
        timestamptz updated_at
    }

    bug_reports {
        text id PK
        text reporter_id FK
        text title
        text location
        text state
        text claimed_by FK
        timestamptz claimed_at
        text fixed_title
        text fixed_content
        text resolved_by FK
        timestamptz resolved_at
        timestamptz created_at
    }

    departments {
        uuid id PK
    }

    ticket_states {
        varchar code PK
    }

    users {
        uuid id PK
    }

    departments ||--o{ projects : "department_id"
    projects ||--o{ tasks : "project_id"
    ticket_states ||--|{ tasks : "state"
    users ||--o{ tasks : "created_by"
    users ||--o{ tasks : "assigned_to"
    departments ||--o{ tasks : "department_id"
    users ||--o{ tasks : "approved_by"
    users ||--o{ tasks : "reviewed_by"
    tasks ||--|{ task_state_transitions : "task_id"
    ticket_states ||--o{ task_state_transitions : "from_state"
    ticket_states ||--|{ task_state_transitions : "to_state"
    users ||--o{ task_state_transitions : "actor_id"
    tasks ||--|{ task_progress_logs : "task_id"
    users ||--|{ task_progress_logs : "user_id"
    tasks ||--|{ task_requests : "task_id"
    users ||--|{ task_requests : "user_id"
    users ||--o{ task_requests : "reviewed_by"
    users ||--o{ attachments : "uploaded_by"
    tasks ||--|{ task_completion_requests : "task_id"
    users ||--|{ task_completion_requests : "requested_by"
    ticket_states ||--|{ task_completion_requests : "state"
    users ||--o{ task_completion_requests : "decided_by"
    users ||--|{ violation_tickets : "user_id"
    departments ||--o{ violation_tickets : "department_id"
    users ||--|{ violation_tickets : "issued_by"
    users ||--o{ violation_tickets : "confirmed_by"
    users ||--o{ violation_tickets : "rejected_by"
    users ||--|{ bug_reports : "reporter_id"
    users ||--o{ bug_reports : "claimed_by"
    users ||--o{ bug_reports : "resolved_by"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 7 (Jobs & Projects). Cross-domain parents (`users`, `departments`, `ticket_states`) are shown as key-only entities. `attachments.owner_id` is a polymorphic reference, so it draws no fixed relationship line.

---

## 6. Planning, Attendance & Leave Funds

Leave requests and balances, attendance records, and overtime.

```mermaid
erDiagram
    leave_requests {
        uuid id PK
        uuid user_id FK
        varchar leave_code FK
        date start_date
        date end_date
        numeric total_days
        text reason
        uuid handover_user_id FK
        approval_status_enum status
        uuid approved_by FK
        timestamptz approved_at
        timestamptz created_at
        timestamptz updated_at
    }

    leave_balance_entries {
        uuid id PK
        uuid user_id FK
        varchar leave_code FK
        leave_entry_type_enum entry_type
        numeric delta_days
        smallint period_year
        varchar(40), reference_type
        uuid reference_id
        text note
        uuid created_by FK
        timestamptz created_at
    }

    attendance_records {
        uuid id PK
        uuid user_id FK
        date work_date
        boolean is_late
        boolean is_early_leave
        varchar leave_code FK
        numeric working_hours
        text note
        timestamptz created_at
        timestamptz updated_at
    }

    overtime_records {
        uuid id PK
        uuid user_id FK
        date work_date
        numeric hours
        boolean is_approved
        uuid approved_by FK
        timestamptz approved_at
        text note
        timestamptz created_at
        timestamptz updated_at
    }

    users {
        uuid id PK
    }

    leave_codes {
        varchar code PK
    }

    users ||--|{ leave_requests : "user_id"
    leave_codes ||--|{ leave_requests : "leave_code"
    users ||--o{ leave_requests : "handover_user_id"
    users ||--o{ leave_requests : "approved_by"
    users ||--|{ attendance_records : "user_id"
    leave_codes ||--o{ attendance_records : "leave_code"
    users ||--|{ leave_balance_entries : "user_id"
    leave_codes ||--|{ leave_balance_entries : "leave_code"
    users ||--o{ leave_balance_entries : "created_by"
    users ||--|{ overtime_records : "user_id"
    users ||--o{ overtime_records : "approved_by"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 8 (Planning, attendance & leave funds). `users` and `leave_codes` are shown as key-only cross-domain entities.

---

## 7. Performance & KPI

The deterministic KPI engine: point rules, score events, and monthly summaries.

```mermaid
erDiagram
    kpi_point_rules {
        varchar code PK
        varchar event
        smallint points
        text description
        boolean is_active
        smallint sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    kpi_score_events {
        uuid id PK
        uuid user_id FK
        uuid task_id FK
        varchar rule_code FK
        smallint points
        smallint period_year
        smallint period_month
        timestamptz occurred_at
        text note
    }

    kpi_monthly_summaries {
        uuid id PK
        uuid user_id FK
        smallint period_month
        smallint period_year
        int total_tasks_assigned
        int completed_on_time
        int completed_urgent_on_time
        int approved_first_time
        int overdue_tasks
        int rejected_tasks
        int extension_requests_count
        numeric attendance_rate
        int perfect_attendance_bonus
        int unapproved_leave_count
        int late_early_count
        int total_kpi_score
        boolean bonus_forfeited
        timestamptz created_at
        timestamptz updated_at
    }

    users {
        uuid id PK
    }

    tasks {
        uuid id PK
    }

    users ||--|{ kpi_score_events : "user_id"
    tasks ||--o{ kpi_score_events : "task_id"
    kpi_point_rules ||--|{ kpi_score_events : "rule_code"
    users ||--|{ kpi_monthly_summaries : "user_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 9 (Performance & KPI). `users` and `tasks` are shown as key-only cross-domain entities.

---

## 8. Platform Settings & Notifications

Key-value settings, the outbound notification log, the user inbox, and export artifacts.

```mermaid
erDiagram
    app_settings {
        uuid id PK
        varchar module_code FK
        varchar key
        jsonb value
        boolean is_secret
        text description
        timestamptz created_at
        timestamptz updated_at
    }

    notifications {
        uuid id PK
        varchar channel
        varchar template
        varchar recipient
        jsonb payload
        notification_status_enum status
        smallint attempts
        varchar related_type
        uuid related_id
        text error_message
        timestamptz sent_at
        timestamptz created_at
        timestamptz updated_at
    }

    user_notifications {
        text id PK
        text user_id FK
        text template
        text payload
        text related_type
        text related_id
        timestamptz read_at
        timestamptz created_at
    }

    export_artifacts {
        text id PK
        text user_id FK
        text file_name
        text mime_type
        text format
        text storage_path
        integer byte_size
        timestamptz created_at
    }

    modules {
        varchar code PK
    }

    users {
        uuid id PK
    }

    modules ||--|{ app_settings : "module_code"
    users ||--|{ user_notifications : "user_id"
    users ||--o{ export_artifacts : "user_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 10 (Platform settings & notifications) and section 11.2 (user_notifications, export_artifacts). `modules` and `users` are shown as key-only cross-domain entities.

---

## 9. Telegram Module

Bot configuration and delivery, viewer link codes, linked bot accounts, AI models/usage, and per-user bot preferences — plus `telegram_accounts`, the multi-account web client backing store.

```mermaid
erDiagram
    telegram_webhook_config {
        text id PK
        text bot_token
        text alert_group_chat_id
        text webhook_url
        boolean is_enabled
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_bot_settings {
        text id PK
        text bot_token
        boolean is_enabled
        text ai_base_url
        text ai_api_key
        text ai_default_model
        boolean push_alerts_enabled
        text ai_bot_token
        boolean ai_bot_enabled
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_links {
        text id PK
        text telegram_user_id
        text user_id FK
        text telegram_chat_id
        text telegram_username
        boolean is_active
        timestamptz last_seen_at
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_link_codes {
        text code_hash PK
        text user_id FK
        timestamptz expires_at
        timestamptz consumed_at
        timestamptz created_at
    }

    telegram_accounts {
        text id PK
        text user_id FK
        text telegram_user_id
        text phone_number
        text username
        text first_name
        text last_name
        text avatar_url
        text encrypted_session
        text session_iv
        text session_auth_tag
        text device_fingerprint
        integer web_slot
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_ai_models {
        text model_id PK
        text display_name
        timestamptz fetched_at
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_ai_usage {
        text user_id PK, FK
        timestamptz window_start
        integer query_count
        timestamptz created_at
        timestamptz updated_at
    }

    telegram_user_prefs {
        text user_id PK, FK
        text selected_model
        timestamptz updated_at
    }

    telegram_language_prefs {
        text telegram_user_id PK
        text language
        timestamptz updated_at
    }

    users {
        uuid id PK
    }

    users ||--|{ telegram_links : "user_id"
    users ||--|{ telegram_link_codes : "user_id"
    users ||--|{ telegram_ai_usage : "user_id"
    users ||--|{ telegram_user_prefs : "user_id"
    users ||--|{ telegram_accounts : "user_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 11.3 (Telegram module). `users` is shown as a key-only cross-domain entity.

---

## 10. Shopify Commerce

The `shoptify` app: sessions and stores, orders through fulfilment/refunds/payouts/expenses, catalog, customers, abandoned checkouts, automation, plus webhook dedup.

```mermaid
erDiagram
    shoptify_sessions {
        text id PK
        text shop
        text state
        boolean is_online
        text scope
        timestamptz expires
        text access_token
        bigint user_id
        text first_name
        text last_name
        text email
        boolean account_owner
        text locale
        boolean collaborator
        boolean email_verified
        text refresh_token
        timestamptz refresh_token_expires
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_stores {
        text id PK
        text name
        text shop_domain
        text access_token
        text webhook_secret
        text scopes
        text iana_timezone
        text country_code
        text primary_domain
        text contact_email
        text plan_name
        timestamptz profile_synced_at
        text webhook_health
        text[] managed_groups
        text currency
        boolean is_active
        timestamptz last_sync_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_orders {
        text id PK
        text store_id FK
        text shopify_order_id
        text order_number
        text customer_email
        text customer_phone
        text shipping_address
        text financial_status
        text fulfillment_status
        text order_status
        text payment_status
        text return_status
        integer total_price
        text currency
        text presentment_currency
        integer presentment_total
        timestamptz cancelled_at
        timestamptz closed_at
        text tags
        text note
        boolean has_exception
        text exception_reason
        timestamptz shopify_created_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_fulfillments {
        text id PK
        text order_id FK
        text shopify_fulfillment_id
        text tracking_company
        text tracking_number
        text tracking_url
        text shipment_status
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_refunds {
        text id PK
        text order_id FK
        text shopify_refund_id
        integer amount
        text currency
        text reason
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_products {
        text id PK
        text store_id FK
        text shopify_product_id
        text title
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_variants {
        text id PK
        text product_id FK
        text store_id FK
        text shopify_variant_id
        text sku
        text master_sku
        integer price
        integer cost_of_goods
        integer available_quantity
        integer min_stock_level
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_customers {
        text id PK
        text email
        text phone
        text display_name
        text locale
        text state
        timestamptz last_order_at
        integer total_orders_count
        integer total_spent
        boolean is_blacklisted
        boolean is_high_risk
        text notes
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_payouts {
        text id PK
        text store_id FK
        text shopify_payout_id
        integer amount
        text currency
        text status
        timestamptz payout_date
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_order_expenses {
        text id PK
        text order_id FK
        integer revenue
        integer cogs
        integer shipping
        integer gateway_fee
        integer ad_spend
        integer net_profit
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_order_line_items {
        text id PK
        text order_id FK
        text shopify_line_item_id
        text title
        text sku
        integer quantity
        integer price
        timestamptz created_at
    }

    shoptify_order_discounts {
        text id PK
        text order_id FK
        text code
        text type
        integer amount
        timestamptz created_at
    }

    shoptify_abandoned_checkouts {
        text id PK
        text store_id FK
        text shopify_checkout_id
        text name
        integer total
        text currency
        text recovery_url
        timestamptz shopify_created_at
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_automation_rules {
        text id PK
        text name
        text store_id FK
        text trigger_event
        text conditions
        text actions
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    shoptify_automation_log {
        text id PK
        text rule_id FK
        text event_key
        text target_type
        text target_id
        text action_results
        timestamptz created_at
    }

    shopify_webhook_dedup {
        text id PK
        timestamptz received_at
    }

    shoptify_stores ||--|{ shoptify_orders : "store_id"
    shoptify_orders ||--|{ shoptify_fulfillments : "order_id"
    shoptify_orders ||--|{ shoptify_refunds : "order_id"
    shoptify_stores ||--|{ shoptify_products : "store_id"
    shoptify_products ||--|{ shoptify_variants : "product_id"
    shoptify_stores ||--|{ shoptify_variants : "store_id"
    shoptify_stores ||--|{ shoptify_payouts : "store_id"
    shoptify_orders ||--|{ shoptify_order_expenses : "order_id"
    shoptify_orders ||--|{ shoptify_order_line_items : "order_id"
    shoptify_orders ||--|{ shoptify_order_discounts : "order_id"
    shoptify_stores ||--|{ shoptify_abandoned_checkouts : "store_id"
    shoptify_stores ||--o{ shoptify_automation_rules : "store_id"
    shoptify_automation_rules ||--|{ shoptify_automation_log : "rule_id"
```

*Source:* `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — section 11.4 (Shopify commerce). `users` is shown as a key-only cross-domain entity where referenced.

---
