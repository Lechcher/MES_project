CREATE TABLE "user_notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"template" text NOT NULL,
	"payload" text,
	"related_type" text,
	"related_id" text,
	"read_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_user_notifications_template" CHECK (template in ('TASK_ACCEPTED', 'TASK_SUBMITTED', 'TASK_APPROVED', 'TASK_RETURNED', 'TASK_CANCELLED', 'TASK_COMPLETION_REQUESTED', 'TASK_COMPLETION_APPROVED', 'TASK_COMPLETION_REJECTED', 'EXTENSION_REQUESTED', 'LATE_SUBMISSION_EXPLAINED', 'LEAVE_REGISTERED', 'LEAVE_APPROVED', 'LEAVE_REJECTED', 'PENALTY_LEAVE_ASSIGNED', 'VIOLATION_TICKET_SUBMITTED', 'VIOLATION_TICKET_CONFIRMED', 'VIOLATION_TICKET_REJECTED'))
);
--> statement-breakpoint
ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_notifications_recipient_created" ON "user_notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_user_notifications_recipient_read" ON "user_notifications" USING btree ("user_id","read_at");