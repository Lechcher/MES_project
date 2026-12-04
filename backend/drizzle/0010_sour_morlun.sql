CREATE TABLE "bug_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"reporter_id" text NOT NULL,
	"title" text NOT NULL,
	"location" text NOT NULL,
	"state" text DEFAULT 'OPEN' NOT NULL,
	"claimed_by" text,
	"claimed_at" timestamp (3) with time zone,
	"fixed_title" text,
	"fixed_content" text,
	"resolved_by" text,
	"resolved_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_bug_reports_state" CHECK (state in ('OPEN', 'IN_PROGRESS', 'FIXED'))
);
--> statement-breakpoint
ALTER TABLE "app_settings" DROP CONSTRAINT "ck_app_settings_module";--> statement-breakpoint
ALTER TABLE "modules" DROP CONSTRAINT "ck_modules_code";--> statement-breakpoint
ALTER TABLE "permissions" DROP CONSTRAINT "ck_permissions_module";--> statement-breakpoint
ALTER TABLE "system_audit_logs" DROP CONSTRAINT "ck_audit_module";--> statement-breakpoint
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_reporter_id_user_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_claimed_by_user_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_bug_reports_reporter_created" ON "bug_reports" USING btree ("reporter_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_bug_reports_created" ON "bug_reports" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "ck_app_settings_module" CHECK (module_code in ('jobs', 'planning', 'performance', 'settings', 'audit-log', 'shoptify', 'bug-reports'));--> statement-breakpoint
ALTER TABLE "modules" ADD CONSTRAINT "ck_modules_code" CHECK (code in ('jobs', 'planning', 'performance', 'settings', 'audit-log', 'shoptify', 'bug-reports'));--> statement-breakpoint
ALTER TABLE "permissions" ADD CONSTRAINT "ck_permissions_module" CHECK (module_code in ('jobs', 'planning', 'performance', 'settings', 'audit-log', 'shoptify', 'bug-reports'));--> statement-breakpoint
ALTER TABLE "system_audit_logs" ADD CONSTRAINT "ck_audit_module" CHECK (module_code is null or module_code in ('jobs', 'planning', 'performance', 'settings', 'audit-log', 'shoptify', 'bug-reports'));