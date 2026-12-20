-- Assistant token accounting, usage ledger and budget caps (ADR-105 Phase 2,
-- ISSUE-240, #573 step 1).
--
-- `assistant_usage_events` is the durable ledger: one row per model call made
-- for the assistant, the composer writing help or an automation run. It
-- records who ran it, where, with which provider and model, and how many
-- tokens the provider reported. No prompt or completion text is stored here.
--
-- The budget columns live on `installation_assistant_config` beside the other
-- installation assistant settings. A null cap means unlimited for that scope;
-- `automations_paused` is the kill switch: while it is on, no new automation
-- run may start. Expand-only: the previous release ignores these columns.

-- postdot:common
CREATE TABLE "assistant_usage_events" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"project_id" text,
	"conversation_id" text,
	"source" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" bigint NOT NULL,
	"output_tokens" bigint NOT NULL,
	"total_tokens" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "assistant_usage_events_source_valid" CHECK("assistant_usage_events"."source" in ('chat', 'composer', 'automation')),
	CONSTRAINT "assistant_usage_events_provider_nonblank" CHECK(length(trim("assistant_usage_events"."provider")) > 0),
	CONSTRAINT "assistant_usage_events_model_nonblank" CHECK(length(trim("assistant_usage_events"."model")) > 0),
	CONSTRAINT "assistant_usage_events_input_valid" CHECK("assistant_usage_events"."input_tokens" >= 0),
	CONSTRAINT "assistant_usage_events_output_valid" CHECK("assistant_usage_events"."output_tokens" >= 0),
	CONSTRAINT "assistant_usage_events_total_valid" CHECK("assistant_usage_events"."total_tokens" >= 0),
	CONSTRAINT "assistant_usage_events_created_positive" CHECK("assistant_usage_events"."created_at" > 0)
);

CREATE INDEX "assistant_usage_events_created_idx" ON "assistant_usage_events" ("created_at");
CREATE INDEX "assistant_usage_events_user_created_idx" ON "assistant_usage_events" ("user_id", "created_at");
CREATE INDEX "assistant_usage_events_project_created_idx" ON "assistant_usage_events" ("project_id", "created_at");

ALTER TABLE "installation_assistant_config" ADD COLUMN "monthly_installation_token_cap" integer;
ALTER TABLE "installation_assistant_config" ADD COLUMN "monthly_user_token_cap" integer;
ALTER TABLE "installation_assistant_config" ADD COLUMN "per_run_token_cap" integer;
ALTER TABLE "installation_assistant_config" ADD COLUMN "automations_paused" integer NOT NULL DEFAULT 0;
ALTER TABLE "installation_assistant_config" ADD CONSTRAINT "installation_assistant_config_monthly_installation_cap_valid" CHECK("installation_assistant_config"."monthly_installation_token_cap" is null or "installation_assistant_config"."monthly_installation_token_cap" > 0);
ALTER TABLE "installation_assistant_config" ADD CONSTRAINT "installation_assistant_config_monthly_user_cap_valid" CHECK("installation_assistant_config"."monthly_user_token_cap" is null or "installation_assistant_config"."monthly_user_token_cap" > 0);
ALTER TABLE "installation_assistant_config" ADD CONSTRAINT "installation_assistant_config_per_run_cap_valid" CHECK("installation_assistant_config"."per_run_token_cap" is null or "installation_assistant_config"."per_run_token_cap" > 0);
ALTER TABLE "installation_assistant_config" ADD CONSTRAINT "installation_assistant_config_automations_paused_valid" CHECK("installation_assistant_config"."automations_paused" in (0, 1));
