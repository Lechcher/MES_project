-- RBAC: per-user permission overrides and custom (non-system) roles.
CREATE TABLE IF NOT EXISTS "user_permissions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	"permission_id" text NOT NULL REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action,
	"effect" text NOT NULL,
	"set_by" text REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_user_permissions_effect" CHECK (effect in ('GRANT', 'DENY'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_user_permissions" ON "user_permissions" USING btree ("user_id","permission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_permissions_permission" ON "user_permissions" USING btree ("permission_id");--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "is_system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "data_scope" text;--> statement-breakpoint
UPDATE "roles" SET "is_system" = TRUE WHERE code in ('SUPER_ADMIN', 'TECH_LEAD', 'HR_MANAGER', 'DEPT_HEAD', 'EMPLOYEE');--> statement-breakpoint
ALTER TABLE "roles" DROP CONSTRAINT IF EXISTS "ck_roles_code";--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "ck_roles_code_format" CHECK (code ~ '^[A-Z][A-Z0-9_]{1,49}$');--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "ck_roles_data_scope" CHECK (data_scope is null or data_scope in ('ALL', 'COMPANY_WIDE', 'DEPARTMENT_ONLY', 'PERSONAL'));--> statement-breakpoint
-- The reviewed permission catalog: the codes this change adds, inserted if
-- absent (the seed carries the same rows for a fresh database).
INSERT INTO "permissions" ("id", "code", "module_code", "description") VALUES
	('perm-jobs.ticket.view', 'jobs.ticket.view', 'jobs', 'Read the ticket board and work queue.'),
	('perm-jobs.ticket.reschedule', 'jobs.ticket.reschedule', 'jobs', 'Move a ticket''s dates on the schedule board.'),
	('perm-jobs.ticket.manage', 'jobs.ticket.manage', 'jobs', 'Edit, delete, duplicate, or import tickets.'),
	('perm-jobs.project.view', 'jobs.project.view', 'jobs', 'Read the project registry.'),
	('perm-settings.telegram.manage', 'settings.telegram.manage', 'settings', 'Manage Telegram bot settings, AI models, and viewer links.'),
	('perm-settings.org.manage', 'settings.org.manage', 'settings', 'Manage the org structure and application settings.'),
	('perm-settings.department.view', 'settings.department.view', 'settings', 'Read the department / division registry.'),
	('perm-settings.notifications.manage', 'settings.notifications.manage', 'settings', 'Administer system notifications.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
-- The reviewed default matrix, applied to databases seeded before it: roles
-- gain the codes their documented behavior grants.
INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT 'rp-' || r.code || '-' || p.code, r.id, p.id
FROM "roles" r
JOIN "permissions" p ON TRUE
WHERE
	-- Super Admin holds the whole catalog.
	(r.code = 'SUPER_ADMIN')
	OR (r.code = 'TECH_LEAD' AND p.code IN (
		'jobs.ticket.view', 'jobs.ticket.reschedule', 'jobs.ticket.manage', 'jobs.project.view',
		'settings.telegram.manage', 'settings.org.manage', 'settings.department.view', 'settings.notifications.manage'))
	OR (r.code = 'HR_MANAGER' AND p.code IN (
		'jobs.ticket.view', 'jobs.ticket.reschedule', 'jobs.ticket.manage', 'jobs.project.view',
		'settings.department.view', 'settings.notifications.manage'))
	OR (r.code = 'DEPT_HEAD' AND p.code IN (
		'jobs.ticket.view', 'jobs.ticket.reschedule', 'jobs.ticket.manage', 'jobs.project.view',
		'settings.department.view'))
	OR (r.code = 'EMPLOYEE' AND p.code IN (
		'jobs.ticket.view', 'jobs.ticket.cancel', 'jobs.ticket.reschedule'))
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Penalty-leave assignment belongs to HR and Super Admin only: a Tech Lead
-- loses the grant the older seed gave them.
DELETE FROM "role_permissions"
WHERE "role_id" = (SELECT "id" FROM "roles" WHERE "code" = 'TECH_LEAD')
	AND "permission_id" = (SELECT "id" FROM "permissions" WHERE "code" = 'planning.leave.assign_penalty');