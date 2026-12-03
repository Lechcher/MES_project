ALTER TABLE "telegram_bot_settings" ADD COLUMN "ai_bot_token" text;--> statement-breakpoint
ALTER TABLE "telegram_bot_settings" ADD COLUMN "ai_bot_enabled" boolean DEFAULT false NOT NULL;