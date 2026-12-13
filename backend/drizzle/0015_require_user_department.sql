-- Every account carries a department: `user.department_id` becomes NOT NULL
-- and its foreign key delete-restricts, so a department that still holds
-- members cannot be deleted (an existing users set blocks the delete instead
-- of silently nulling them).
--
-- The migration is additive and idempotent: re-running it rewrites nothing
-- that already conforms. It follows the change's design.md:
--   1. A migrated database with no departments gets an "Unassigned"
--      placeholder, so a fresh install always has a backfill target and a
--      department to assign at account creation.
--   2. Existing departmentless accounts are backfilled to the earliest
--      created department (the placeholder only when there is no other),
--      with a NOTICE per affected account so the operator can review.
--   3. The foreign key swaps from ON DELETE SET NULL to ON DELETE RESTRICT
--      and the column becomes NOT NULL.
--> statement-breakpoint
INSERT INTO "departments" ("id", "code", "name", "department_type", "created_at", "updated_at")
SELECT 'dept-unassigned', 'UNASSIGNED', 'Unassigned', 'DEPARTMENT', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "departments");--> statement-breakpoint
DO $$
DECLARE
	fallback_id text;
	affected record;
BEGIN
	SELECT id INTO fallback_id
	FROM "departments"
	WHERE id <> 'dept-unassigned'
	ORDER BY "created_at", id
	LIMIT 1;

	IF fallback_id IS NULL THEN
		fallback_id := 'dept-unassigned';
	END IF;

	FOR affected IN
		SELECT id, "user_code" FROM "user" WHERE "department_id" IS NULL
	LOOP
		UPDATE "user"
		SET "department_id" = fallback_id, "updated_at" = now()
		WHERE id = affected.id;
		RAISE NOTICE 'Backfilled account % (%) into department %',
			affected.id, affected."user_code", fallback_id;
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "user" DROP CONSTRAINT IF EXISTS "user_department_id_departments_id_fk";--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "department_id" SET NOT NULL;