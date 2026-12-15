CREATE TABLE "department_permissions" (
	"id" text PRIMARY KEY NOT NULL,
	"department_id" text NOT NULL,
	"permission_id" text NOT NULL,
	"granted_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "department_permissions" ADD CONSTRAINT "department_permissions_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_permissions" ADD CONSTRAINT "department_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_department_permissions" ON "department_permissions" USING btree ("department_id","permission_id");--> statement-breakpoint
CREATE INDEX "idx_department_permissions_permission" ON "department_permissions" USING btree ("permission_id");