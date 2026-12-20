-- AI media generation foundation (Track A1): provenance on media assets, the
-- leased generation job table, and the installation monthly image cap.
--
-- `media_assets.generation_*` records where an AI-generated asset came from.
-- Uploads leave every column null; only the generation ingest sets them, so
-- provenance survives the metadata stripping every upload goes through.
-- `generated_at` is an ISO timestamp because it is provenance text a person
-- may read, not a scheduling instant the store compares.
--
-- `media_generation_jobs` is the unit of spend, the queue entry and the audit
-- record at once, following the `project_exports` leased-job pattern. Unlike
-- an export, re-submitting costs money off-platform, so the lease covers
-- submission itself: `markSubmitting` writes `effect_started_at` before the
-- provider is called, and a job recovered after a crash with that fence set
-- is parked as `submit_ambiguous`, never blindly submitted twice.
--
-- `monthly_image_generation_cap` on `installation_assistant_config` bounds
-- how many billable image jobs one installation may start per calendar month;
-- null means unlimited, mirroring the token caps from 0093.

-- postdot:common
ALTER TABLE "media_assets" ADD COLUMN "generation_origin" text;
ALTER TABLE "media_assets" ADD COLUMN "generation_model" text;
ALTER TABLE "media_assets" ADD COLUMN "generation_prompt" text;
ALTER TABLE "media_assets" ADD COLUMN "generated_at" text;
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_generation_origin_valid" CHECK("media_assets"."generation_origin" is null or "media_assets"."generation_origin" = 'ai-generated');

CREATE TABLE "media_generation_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text,
	"modality" text NOT NULL,
	"status" text NOT NULL DEFAULT 'queued',
	"provider_connection_id" text,
	"model_id" text,
	"prompt" text NOT NULL,
	"parameters_json" text NOT NULL DEFAULT '{}',
	"effect_started_at" bigint,
	"external_job_id" text,
	"idempotency_key" text,
	"media_asset_id" text,
	"estimated_cost_micros" integer,
	"error_message" text,
	"lease_owner" text,
	"lease_expires_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"completed_at" bigint,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "media_generation_jobs_modality_valid" CHECK("media_generation_jobs"."modality" in ('image', 'video', 'audio')),
	CONSTRAINT "media_generation_jobs_status_valid" CHECK("media_generation_jobs"."status" in ('queued', 'submitting', 'running', 'submit_ambiguous', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "media_generation_jobs_prompt_nonblank" CHECK(length(trim("media_generation_jobs"."prompt")) > 0),
	CONSTRAINT "media_generation_jobs_cost_valid" CHECK("media_generation_jobs"."estimated_cost_micros" is null or "media_generation_jobs"."estimated_cost_micros" >= 0)
);

-- One job per durable tool call: a crash or retry replays the stored row
-- instead of submitting (and paying) twice. Completed rows keep no CHECK
-- tying them to an asset, because deleting the asset sets the FK null.
CREATE UNIQUE INDEX "media_generation_jobs_idempotency_uidx" ON "media_generation_jobs" ("idempotency_key") WHERE "idempotency_key" is not null;

CREATE INDEX "media_generation_jobs_project_created_idx" ON "media_generation_jobs" ("project_id", "created_at");

CREATE INDEX "media_generation_jobs_user_created_idx" ON "media_generation_jobs" ("user_id", "created_at");

CREATE INDEX "media_generation_jobs_status_created_idx" ON "media_generation_jobs" ("status", "created_at");

ALTER TABLE "installation_assistant_config" ADD COLUMN "monthly_image_generation_cap" integer;
ALTER TABLE "installation_assistant_config" ADD CONSTRAINT "installation_assistant_config_monthly_image_generation_cap_valid" CHECK("installation_assistant_config"."monthly_image_generation_cap" is null or "installation_assistant_config"."monthly_image_generation_cap" > 0);
