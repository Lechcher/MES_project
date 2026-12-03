ALTER TABLE "violation_tickets" ALTER COLUMN "state" SET DEFAULT 'DRAFT';--> statement-breakpoint
ALTER TABLE "violation_tickets" DROP COLUMN "province";--> statement-breakpoint
ALTER TABLE "violation_tickets" DROP COLUMN "reason";--> statement-breakpoint
ALTER TABLE "violation_tickets" DROP COLUMN "consequences";--> statement-breakpoint
ALTER TABLE "violation_tickets" DROP COLUMN "commitment";