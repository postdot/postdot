-- Bringing past posts (SPEC-030).
--
-- `publications.imported_at` says that a publication was read from its network and never went out
-- through Postdot. It then stays out of everything that counts deliveries. Beside it are who can
-- read the post on the network, and the messages that follow the first one of a thread.
-- `past_post_imports` holds one row per channel of a project: what was asked, how far the reading
-- went and what it brought, so that the next run goes on from there.
--
-- Expand-only: an older release ignores the columns and the table, and shows these posts as
-- published ones.

-- postdot:common
ALTER TABLE "publications" ADD COLUMN "imported_at" bigint;
ALTER TABLE "publications" ADD COLUMN "imported_visibility" text;
ALTER TABLE "publications" ADD COLUMN "imported_messages_json" text;

CREATE INDEX "publications_channel_external_idx" ON "publications" ("channel_id", "external_id");
CREATE UNIQUE INDEX "publications_imported_external_uidx" ON "publications" ("channel_id", "external_id") WHERE "imported_at" IS NOT NULL;

CREATE TABLE "past_post_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"state" text NOT NULL,
	"problem" text,
	"range" text NOT NULL,
	"since_at" bigint,
	"copy_pictures" integer NOT NULL,
	"max_reads" bigint NOT NULL,
	"destination_revision" bigint NOT NULL,
	"cursor" text,
	"waiting_json" text NOT NULL DEFAULT '[]',
	"loose_assets_json" text NOT NULL DEFAULT '[]',
	"brought" bigint NOT NULL DEFAULT 0,
	"joined" bigint NOT NULL DEFAULT 0,
	"already_here" bigint NOT NULL DEFAULT 0,
	"left_out" bigint NOT NULL DEFAULT 0,
	"read_count" bigint NOT NULL DEFAULT 0,
	"pictures" bigint NOT NULL DEFAULT 0,
	"pictures_missed" bigint NOT NULL DEFAULT 0,
	"announced" bigint NOT NULL DEFAULT 0,
	"pass_started_at" bigint,
	"covered_from" bigint,
	"covered_to" bigint,
	"requested_by_user_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"claim_token" text,
	"lease_expires_at" bigint,
	"resume_at" bigint,
	"failures" bigint NOT NULL DEFAULT 0,
	"started_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"finished_at" bigint,
	CONSTRAINT "past_post_imports_state_valid" CHECK("state" IN ('queued', 'running', 'stopped', 'completed', 'failed')),
	CONSTRAINT "past_post_imports_problem_valid" CHECK("state" <> 'failed' OR "problem" IS NOT NULL),
	FOREIGN KEY ("project_id","channel_id") REFERENCES "project_channel_attachments"("project_id","channel_id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE UNIQUE INDEX "past_post_imports_project_channel_uidx" ON "past_post_imports" ("project_id", "channel_id");
CREATE UNIQUE INDEX "past_post_imports_active_channel_uidx" ON "past_post_imports" ("channel_id") WHERE "state" IN ('queued', 'running');
CREATE INDEX "past_post_imports_state_idx" ON "past_post_imports" ("state", "updated_at");
