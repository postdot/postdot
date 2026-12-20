-- Event triggers for agentic automations (issue 573 lot 2): an automation
-- may also wake when something happens in its project instead of only on a
-- schedule or by hand. `trigger_kind` gains 'event' and `event_kind` names
-- the happening: 'comment_received' (a new comment on a publication),
-- 'publication_failed' (a publication settled as failed) or 'feed_item'
-- (a new RSS/Atom item was ingested). An event automation carries no
-- schedule; a scheduled one carries no event kind.
--
-- Each event run records its `event_kind` and a duplicate-suppression `event_key` (the
-- comment, publication or feed item identity) on the run row. The unique
-- partial index on (automation_id, event_kind, event_key) makes the same
-- happening claim a run at most once per automation, however often the
-- emitter retries.
--
-- SQLite cannot alter a CHECK constraint, so both tables are rebuilt with
-- their data and indexes (create-copy-drop-rename, so the runs table's
-- foreign key to the automations table never needs rewriting); PostgreSQL
-- drops and re-adds the widened constraints in place.
--
-- Expand-only: the previous release ignores the new columns and keeps
-- running manual and scheduled automations.

-- postdot:common
ALTER TABLE "agentic_automations" ADD COLUMN "event_kind" text;

ALTER TABLE "agentic_automation_runs" ADD COLUMN "event_kind" text;

ALTER TABLE "agentic_automation_runs" ADD COLUMN "event_key" text;

-- postdot:sqlite
CREATE TABLE "agentic_automations_new" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"trigger_kind" text NOT NULL,
	"schedule_json" text,
	"allowed_actions_json" text NOT NULL DEFAULT '[]',
	"channel_ids_json" text,
	"max_actions_per_run" integer NOT NULL DEFAULT 5,
	"per_run_token_cap" integer,
	"model" text,
	"status" text NOT NULL DEFAULT 'active',
	"paused_reason" text,
	"consecutive_failures" integer NOT NULL DEFAULT 0,
	"next_run_at" bigint,
	"last_run_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"event_kind" text,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "agentic_automations_name_nonblank" CHECK(length(trim("agentic_automations_new"."name")) > 0),
	CONSTRAINT "agentic_automations_instructions_nonblank" CHECK(length(trim("agentic_automations_new"."instructions")) > 0),
	CONSTRAINT "agentic_automations_trigger_valid" CHECK("agentic_automations_new"."trigger_kind" in ('manual', 'schedule', 'event')),
	CONSTRAINT "agentic_automations_schedule_when_scheduled" CHECK((("agentic_automations_new"."trigger_kind" <> 'schedule' or "agentic_automations_new"."schedule_json" is not null) and ("agentic_automations_new"."trigger_kind" = 'schedule' or "agentic_automations_new"."schedule_json" is null))),
	CONSTRAINT "agentic_automations_event_kind_valid" CHECK("agentic_automations_new"."event_kind" is null or "agentic_automations_new"."event_kind" in ('comment_received', 'publication_failed', 'feed_item')),
	CONSTRAINT "agentic_automations_event_coherent" CHECK((not ("agentic_automations_new"."trigger_kind" = 'event' and "agentic_automations_new"."event_kind" is null)) and (not ("agentic_automations_new"."trigger_kind" <> 'event' and "agentic_automations_new"."event_kind" is not null))),
	CONSTRAINT "agentic_automations_max_actions_valid" CHECK("agentic_automations_new"."max_actions_per_run" >= 1),
	CONSTRAINT "agentic_automations_per_run_cap_valid" CHECK("agentic_automations_new"."per_run_token_cap" is null or "agentic_automations_new"."per_run_token_cap" > 0),
	CONSTRAINT "agentic_automations_status_valid" CHECK("agentic_automations_new"."status" in ('active', 'paused')),
	CONSTRAINT "agentic_automations_failures_valid" CHECK("agentic_automations_new"."consecutive_failures" >= 0),
	CONSTRAINT "agentic_automations_created_positive" CHECK("agentic_automations_new"."created_at" > 0),
	CONSTRAINT "agentic_automations_updated_positive" CHECK("agentic_automations_new"."updated_at" > 0)
);

INSERT INTO "agentic_automations_new" ("id", "project_id", "owner_user_id", "name", "instructions", "trigger_kind", "schedule_json", "allowed_actions_json", "channel_ids_json", "max_actions_per_run", "per_run_token_cap", "model", "status", "paused_reason", "consecutive_failures", "next_run_at", "last_run_at", "created_at", "updated_at", "event_kind")
SELECT "id", "project_id", "owner_user_id", "name", "instructions", "trigger_kind", CASE WHEN "trigger_kind" = 'schedule' THEN "schedule_json" ELSE NULL END, "allowed_actions_json", "channel_ids_json", "max_actions_per_run", "per_run_token_cap", "model", "status", "paused_reason", "consecutive_failures", "next_run_at", "last_run_at", "created_at", "updated_at", "event_kind" FROM "agentic_automations";

DROP TABLE "agentic_automations";

ALTER TABLE "agentic_automations_new" RENAME TO "agentic_automations";

CREATE TABLE "agentic_automation_runs_new" (
	"id" text PRIMARY KEY NOT NULL,
	"automation_id" text NOT NULL,
	"project_id" text NOT NULL,
	"triggered_by" text NOT NULL,
	"triggered_by_user_id" text,
	"scheduled_for" bigint,
	"status" text NOT NULL,
	"summary" text,
	"actions_taken_json" text NOT NULL DEFAULT '[]',
	"input_tokens" bigint NOT NULL DEFAULT 0,
	"output_tokens" bigint NOT NULL DEFAULT 0,
	"total_tokens" bigint NOT NULL DEFAULT 0,
	"error_message" text,
	"started_at" bigint NOT NULL,
	"finished_at" bigint,
	"event_kind" text,
	"event_key" text,
	FOREIGN KEY ("automation_id") REFERENCES "agentic_automations"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("triggered_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "agentic_automation_runs_trigger_valid" CHECK("agentic_automation_runs_new"."triggered_by" in ('schedule', 'manual', 'event')),
	CONSTRAINT "agentic_automation_runs_event_kind_valid" CHECK("agentic_automation_runs_new"."event_kind" is null or "agentic_automation_runs_new"."event_kind" in ('comment_received', 'publication_failed', 'feed_item')),
	CONSTRAINT "agentic_automation_runs_event_key_valid" CHECK("agentic_automation_runs_new"."event_key" is null or length(trim("agentic_automation_runs_new"."event_key")) > 0),
	CONSTRAINT "agentic_automation_runs_event_coherent" CHECK((("agentic_automation_runs_new"."triggered_by" = 'event' and "agentic_automation_runs_new"."event_kind" is not null and "agentic_automation_runs_new"."event_key" is not null) or ("agentic_automation_runs_new"."triggered_by" <> 'event' and "agentic_automation_runs_new"."event_kind" is null and "agentic_automation_runs_new"."event_key" is null))),
	CONSTRAINT "agentic_automation_runs_status_valid" CHECK("agentic_automation_runs_new"."status" in ('running', 'completed', 'failed', 'budget_exceeded', 'paused')),
	CONSTRAINT "agentic_automation_runs_input_valid" CHECK("agentic_automation_runs_new"."input_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_output_valid" CHECK("agentic_automation_runs_new"."output_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_total_valid" CHECK("agentic_automation_runs_new"."total_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_started_positive" CHECK("agentic_automation_runs_new"."started_at" > 0)
);

INSERT INTO "agentic_automation_runs_new" ("id", "automation_id", "project_id", "triggered_by", "triggered_by_user_id", "scheduled_for", "status", "summary", "actions_taken_json", "input_tokens", "output_tokens", "total_tokens", "error_message", "started_at", "finished_at", "event_kind", "event_key")
SELECT "id", "automation_id", "project_id", "triggered_by", "triggered_by_user_id", "scheduled_for", "status", "summary", "actions_taken_json", "input_tokens", "output_tokens", "total_tokens", "error_message", "started_at", "finished_at", "event_kind", "event_key" FROM "agentic_automation_runs";

DROP TABLE "agentic_automation_runs";

ALTER TABLE "agentic_automation_runs_new" RENAME TO "agentic_automation_runs";

CREATE INDEX "agentic_automations_project_idx" ON "agentic_automations" ("project_id", "created_at");

CREATE INDEX "agentic_automations_due_idx" ON "agentic_automations" ("status", "next_run_at", "id");

CREATE INDEX "agentic_automations_owner_idx" ON "agentic_automations" ("owner_user_id");

CREATE INDEX "agentic_automation_runs_automation_idx" ON "agentic_automation_runs" ("automation_id", "started_at", "id");

CREATE UNIQUE INDEX "agentic_automation_runs_occurrence_key" ON "agentic_automation_runs" ("automation_id", "scheduled_for") WHERE "scheduled_for" IS NOT NULL;

CREATE INDEX "agentic_automation_runs_project_idx" ON "agentic_automation_runs" ("project_id");

CREATE INDEX "agentic_automation_runs_triggered_by_user_idx" ON "agentic_automation_runs" ("triggered_by_user_id");

-- postdot:common
CREATE INDEX "agentic_automations_event_idx" ON "agentic_automations" ("project_id", "status", "event_kind", "id") WHERE "event_kind" IS NOT NULL;

CREATE UNIQUE INDEX "agentic_automation_runs_event_key" ON "agentic_automation_runs" ("automation_id", "event_kind", "event_key") WHERE "event_key" IS NOT NULL;

-- postdot:postgres
UPDATE "agentic_automations" SET "schedule_json" = NULL WHERE "trigger_kind" <> 'schedule' AND "schedule_json" IS NOT NULL;

ALTER TABLE "agentic_automations" DROP CONSTRAINT "agentic_automations_trigger_valid";

ALTER TABLE "agentic_automations" ADD CONSTRAINT "agentic_automations_trigger_valid" CHECK("agentic_automations"."trigger_kind" in ('manual', 'schedule', 'event'));

ALTER TABLE "agentic_automations" DROP CONSTRAINT "agentic_automations_schedule_when_scheduled";

ALTER TABLE "agentic_automations" ADD CONSTRAINT "agentic_automations_schedule_when_scheduled" CHECK((("agentic_automations"."trigger_kind" <> 'schedule' or "agentic_automations"."schedule_json" is not null) and ("agentic_automations"."trigger_kind" = 'schedule' or "agentic_automations"."schedule_json" is null)));

ALTER TABLE "agentic_automations" ADD CONSTRAINT "agentic_automations_event_kind_valid" CHECK("agentic_automations"."event_kind" is null or "agentic_automations"."event_kind" in ('comment_received', 'publication_failed', 'feed_item'));

ALTER TABLE "agentic_automations" ADD CONSTRAINT "agentic_automations_event_coherent" CHECK((not ("agentic_automations"."trigger_kind" = 'event' and "agentic_automations"."event_kind" is null)) and (not ("agentic_automations"."trigger_kind" <> 'event' and "agentic_automations"."event_kind" is not null)));

ALTER TABLE "agentic_automation_runs" DROP CONSTRAINT "agentic_automation_runs_trigger_valid";

ALTER TABLE "agentic_automation_runs" ADD CONSTRAINT "agentic_automation_runs_trigger_valid" CHECK("agentic_automation_runs"."triggered_by" in ('schedule', 'manual', 'event'));

ALTER TABLE "agentic_automation_runs" ADD CONSTRAINT "agentic_automation_runs_event_kind_valid" CHECK("agentic_automation_runs"."event_kind" is null or "agentic_automation_runs"."event_kind" in ('comment_received', 'publication_failed', 'feed_item'));

ALTER TABLE "agentic_automation_runs" ADD CONSTRAINT "agentic_automation_runs_event_key_valid" CHECK("agentic_automation_runs"."event_key" is null or length(trim("agentic_automation_runs"."event_key")) > 0);

ALTER TABLE "agentic_automation_runs" ADD CONSTRAINT "agentic_automation_runs_event_coherent" CHECK((("agentic_automation_runs"."triggered_by" = 'event' and "agentic_automation_runs"."event_kind" is not null and "agentic_automation_runs"."event_key" is not null) or ("agentic_automation_runs"."triggered_by" <> 'event' and "agentic_automation_runs"."event_kind" is null and "agentic_automation_runs"."event_key" is null)));
