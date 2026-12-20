-- Agentic automations (issue 573 step 2): a trigger wakes the existing
-- Assistant agent with a plain-language mission, inside permissions chosen
-- per automation at setup time.
--
-- `allowed_actions_json` is the permission grant: a JSON array drawn from
-- 'draft', 'schedule', 'publish' and 'reply_comments'. Publishing is never
-- hardcoded off; an automation may publish directly only when its owner
-- enabled 'publish' here, and the grant is re-read from this row before
-- every run. `channel_ids_json` null means every channel of the project;
-- a JSON array scopes the run to those channels. `schedule_json` holds
-- { daysOfWeek, hour, minute, timeZone } for schedule triggers and is null
-- for manual ones, so event triggers can join later without reshaping the
-- table. `next_run_at` is the epoch-ms instant the scheduler claims next;
-- the runs table keeps one row per occurrence under the unique index on
-- (automation_id, scheduled_for), so overlapping ticks never run the same
-- scheduled occurrence twice. Three consecutive failed runs pause the
-- automation (`consecutive_failures` reaching 3 sets status 'paused' with
-- a reason); a completed run resets the counter.
--
-- Expand-only: the previous release ignores these tables.

-- postdot:common
CREATE TABLE "agentic_automations" (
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
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "agentic_automations_name_nonblank" CHECK(length(trim("agentic_automations"."name")) > 0),
	CONSTRAINT "agentic_automations_instructions_nonblank" CHECK(length(trim("agentic_automations"."instructions")) > 0),
	CONSTRAINT "agentic_automations_trigger_valid" CHECK("agentic_automations"."trigger_kind" in ('manual', 'schedule')),
	CONSTRAINT "agentic_automations_schedule_when_scheduled" CHECK("agentic_automations"."trigger_kind" <> 'schedule' or "agentic_automations"."schedule_json" is not null),
	CONSTRAINT "agentic_automations_max_actions_valid" CHECK("agentic_automations"."max_actions_per_run" >= 1),
	CONSTRAINT "agentic_automations_per_run_cap_valid" CHECK("agentic_automations"."per_run_token_cap" is null or "agentic_automations"."per_run_token_cap" > 0),
	CONSTRAINT "agentic_automations_status_valid" CHECK("agentic_automations"."status" in ('active', 'paused')),
	CONSTRAINT "agentic_automations_failures_valid" CHECK("agentic_automations"."consecutive_failures" >= 0),
	CONSTRAINT "agentic_automations_created_positive" CHECK("agentic_automations"."created_at" > 0),
	CONSTRAINT "agentic_automations_updated_positive" CHECK("agentic_automations"."updated_at" > 0)
);

CREATE TABLE "agentic_automation_runs" (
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
	FOREIGN KEY ("automation_id") REFERENCES "agentic_automations"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("triggered_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "agentic_automation_runs_trigger_valid" CHECK("agentic_automation_runs"."triggered_by" in ('schedule', 'manual')),
	CONSTRAINT "agentic_automation_runs_status_valid" CHECK("agentic_automation_runs"."status" in ('running', 'completed', 'failed', 'budget_exceeded', 'paused')),
	CONSTRAINT "agentic_automation_runs_input_valid" CHECK("agentic_automation_runs"."input_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_output_valid" CHECK("agentic_automation_runs"."output_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_total_valid" CHECK("agentic_automation_runs"."total_tokens" >= 0),
	CONSTRAINT "agentic_automation_runs_started_positive" CHECK("agentic_automation_runs"."started_at" > 0)
);

CREATE INDEX "agentic_automations_project_idx" ON "agentic_automations" ("project_id", "created_at");
CREATE INDEX "agentic_automations_due_idx" ON "agentic_automations" ("status", "next_run_at");
CREATE INDEX "agentic_automation_runs_automation_idx" ON "agentic_automation_runs" ("automation_id", "started_at");
CREATE UNIQUE INDEX "agentic_automation_runs_occurrence_key" ON "agentic_automation_runs" ("automation_id", "scheduled_for") WHERE "scheduled_for" IS NOT NULL;
