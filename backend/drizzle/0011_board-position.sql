-- Board position for the Jobs kanban lanes. Nullable on add, backfilled per
-- lane by creation order, then maintained by triggers (see design.md D2 in the
-- refactor-jobs-board change). The column is not declared NOT NULL so domain
-- inserts can omit it; the BEFORE INSERT/UPDATE triggers keep it populated.
ALTER TABLE "tasks" ADD COLUMN "board_position" double precision;--> statement-breakpoint
WITH ranked AS (
	SELECT
		id,
		row_number() OVER (PARTITION BY state ORDER BY created_at, id) AS rn
	FROM "tasks"
)
UPDATE "tasks" t SET "board_position" = ranked.rn FROM ranked WHERE ranked.id = t.id;--> statement-breakpoint
CREATE INDEX "idx_tasks_state_position" ON "tasks" USING btree ("state","board_position");--> statement-breakpoint
-- New rows that do not specify a position are appended to the end of their
-- state's lane.
CREATE OR REPLACE FUNCTION tasks_board_position_insert() RETURNS trigger AS $$
BEGIN
	IF NEW.board_position IS NULL THEN
		SELECT COALESCE(MAX(board_position), 0) + 1 INTO NEW.board_position
		FROM "tasks"
		WHERE state = NEW.state;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS tasks_board_position_insert ON "tasks";--> statement-breakpoint
CREATE TRIGGER tasks_board_position_insert
	BEFORE INSERT ON "tasks"
	FOR EACH ROW EXECUTE FUNCTION tasks_board_position_insert();--> statement-breakpoint
-- A state change appends the ticket to the end of the target lane, no matter
-- which code path performed the transition. Same-state updates keep the row's
-- position untouched (same-lane reordering writes positions explicitly).
CREATE OR REPLACE FUNCTION tasks_board_position_update() RETURNS trigger AS $$
BEGIN
	IF NEW.state IS DISTINCT FROM OLD.state THEN
		SELECT COALESCE(MAX(board_position), 0) + 1 INTO NEW.board_position
		FROM "tasks"
		WHERE state = NEW.state;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS tasks_board_position_update ON "tasks";--> statement-breakpoint
CREATE TRIGGER tasks_board_position_update
	BEFORE UPDATE OF state ON "tasks"
	FOR EACH ROW EXECUTE FUNCTION tasks_board_position_update();
