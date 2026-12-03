CREATE TABLE IF NOT EXISTS "telegram_language_prefs" (
	"telegram_user_id" text PRIMARY KEY NOT NULL,
	"language" text NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_telegram_language_prefs_language" CHECK ("language" in ('en', 'vi'))
);