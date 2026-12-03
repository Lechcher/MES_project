CREATE TABLE "violation_tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"user_id" text NOT NULL,
	"department_id" text,
	"issued_by" text NOT NULL,
	"province" text NOT NULL,
	"reason" text NOT NULL,
	"consequences" text NOT NULL,
	"commitment" text NOT NULL,
	"state" text DEFAULT 'REQ' NOT NULL,
	"confirmed_by" text,
	"confirmed_at" timestamp (3) with time zone,
	"rejected_by" text,
	"rejected_at" timestamp (3) with time zone,
	"decision_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "violation_tickets_code_unique" UNIQUE("code"),
	CONSTRAINT "ck_violation_state" CHECK (state in ('REQ', 'APP', 'REJ', 'CAN'))
);
--> statement-breakpoint
ALTER TABLE "kpi_monthly_summaries" ADD COLUMN "bonus_forfeited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "violation_tickets" ADD CONSTRAINT "violation_tickets_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "violation_tickets" ADD CONSTRAINT "violation_tickets_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "violation_tickets" ADD CONSTRAINT "violation_tickets_issued_by_user_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "violation_tickets" ADD CONSTRAINT "violation_tickets_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "violation_tickets" ADD CONSTRAINT "violation_tickets_rejected_by_user_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_violation_user" ON "violation_tickets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_violation_department" ON "violation_tickets" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "idx_violation_issuer" ON "violation_tickets" USING btree ("issued_by");--> statement-breakpoint
CREATE INDEX "idx_violation_state" ON "violation_tickets" USING btree ("state");