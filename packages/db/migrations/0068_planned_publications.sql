-- Planned publications (0.8 candidate 4): a dated publication that never
-- publishes and never counts against cadence until somebody confirms it to
-- Scheduled.
--
-- The publications CHECK constraints gain the 'planned' state. Planned rows
-- need a scheduled time and a target revision, exactly like scheduled rows.
-- SQLite rebuilds the table with the full current column list (baseline
-- columns, then the remote-removal, remote-edit/pin/engagement and recurrence
-- columns appended by later migrations, in append order): the replacement
-- is built beside the original with its CHECK clauses qualified under the
-- temporary name, rows are copied across, the original is dropped, and the
-- rename to publications rewrites the temporary name in the stored schema,
-- so child foreign keys keep pointing at the name they always had.
-- PostgreSQL alters the three constraints in place.
-- The retirement triggers learn the new state on both engines, so an
-- archived project stays read-only for planned work too. Every index and
-- trigger on the SQLite table is recreated after the rebuild, as are the
-- four triggers on other tables that read publications: the rename
-- revalidates the whole schema and would fail while they reference the
-- dropped original.
--
-- Expand-only: older releases reject a 'planned' row through their old
-- CHECK constraint, which is the safe direction for a rolling upgrade.

-- postdot:sqlite
DROP TRIGGER "publication_moves_same_post";

DROP TRIGGER "shared_channels_jobs_effect_admission";

DROP TRIGGER "shared_channels_publication_comment_replies_effect_admission";

DROP TRIGGER "shared_channels_publication_first_comments_effect_admission";

CREATE TABLE "publications_new" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"post_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"target_revision_id" text,
	"delivery_mode" text NOT NULL,
	"review_state" text NOT NULL,
	"state" text NOT NULL,
	"scheduled_at" bigint,
	"published_at" bigint,
	"external_id" text,
	"external_url" text,
	"error_message" text,
	"created_by_actor_id" text NOT NULL,
	"scheduled_by_actor_id" text,
	"state_changed_by_actor_id" text NOT NULL,
	"published_by_actor_id" text,
	"last_assessed_profile_version_id" text,
	"profile_assessment_issues_json" text DEFAULT '[]' NOT NULL,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL, "confirmed_destination_revision" bigint DEFAULT 0 NOT NULL,
	"remote_removal_state" text,
	"remote_removed_at" bigint,
	"remote_removed_by_actor_id" text,
	"remote_removal_error" text,
	"remote_removal_requires_reconnect" bigint DEFAULT 0 NOT NULL,
	"remote_removal_claim_token" text,
	"remote_removal_lease_expires_at" bigint,
	"remote_removal_effect_started_at" bigint,
	"remote_removal_requested_at" bigint,
	"remote_removal_requested_by_actor_id" text,
	"remote_removal_error_code" text,
	"remote_edit_claim_token" text,
	"remote_edit_revision" text,
	"remote_edit_content_json" text,
	"remote_pin_claim_token" text,
	"remote_pin_revision" text,
	"remote_pinned" integer,
	"remote_like_revision" text,
	"remote_liked" integer,
	"remote_repost_revision" text,
	"remote_reposted" integer,
	"remote_repost_reference" text,
	"recurrence_interval_days" bigint,
	"recurrence_max_runs" bigint,
	"recurrence_run_count" bigint NOT NULL DEFAULT 0,
	"recurrence_active" bigint NOT NULL DEFAULT 0,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","post_id") REFERENCES "posts"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","channel_id") REFERENCES project_channel_attachments(project_id,channel_id) ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","created_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","scheduled_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","state_changed_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","published_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","last_assessed_profile_version_id") REFERENCES project_channel_profiles(project_id,profile_id) ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "publications_target_revision_id_nonblank" CHECK("publications_new"."target_revision_id" is null or length(trim("publications_new"."target_revision_id")) > 0),
	CONSTRAINT "publications_delivery_mode_valid" CHECK("publications_new"."delivery_mode" in ('manual', 'automatic')),
	CONSTRAINT "publications_review_state_valid" CHECK("publications_new"."review_state" in ('compatible', 'review_required')),
	CONSTRAINT "publications_profile_assessment_issues_array" CHECK(json_valid("publications_new"."profile_assessment_issues_json") and json_type("publications_new"."profile_assessment_issues_json") = 'array'),
	CONSTRAINT "publications_scheduled_target_valid" CHECK(("publications_new"."state" <> 'scheduled' and "publications_new"."state" <> 'planned') or "publications_new"."target_revision_id" is not null),
	CONSTRAINT "publications_state_valid" CHECK("publications_new"."state" in ('draft', 'planned', 'scheduled', 'ready', 'publishing', 'published', 'failed', 'ambiguous', 'cancelled')),
	CONSTRAINT "publications_schedule_consistent" CHECK(("publications_new"."scheduled_at" is null and "publications_new"."scheduled_by_actor_id" is null) or ("publications_new"."scheduled_at" is not null and "publications_new"."scheduled_by_actor_id" is not null)),
	CONSTRAINT "publications_scheduled_state_has_time" CHECK(("publications_new"."state" <> 'scheduled' and "publications_new"."state" <> 'planned') or "publications_new"."scheduled_at" is not null),
	CONSTRAINT "publications_published_state_complete" CHECK("publications_new"."state" <> 'published' or ("publications_new"."published_at" is not null and "publications_new"."published_by_actor_id" is not null)),
	CONSTRAINT "publications_unpublished_state_has_no_result" CHECK("publications_new"."state" = 'published' or ("publications_new"."published_at" is null and "publications_new"."published_by_actor_id" is null)),
	CONSTRAINT "publications_failure_has_error" CHECK("publications_new"."state" not in ('failed', 'ambiguous') or ("publications_new"."error_message" is not null and length(trim("publications_new"."error_message")) > 0)),
	CONSTRAINT "publications_nonfailure_has_no_error" CHECK("publications_new"."state" in ('failed', 'ambiguous') or "publications_new"."error_message" is null),
	CONSTRAINT "publications_recurrence_interval_valid" CHECK("recurrence_interval_days" is null or ("recurrence_interval_days" >= 7 and "recurrence_interval_days" <= 365)),
	CONSTRAINT "publications_recurrence_max_runs_valid" CHECK("recurrence_max_runs" is null or "recurrence_max_runs" >= 1),
	CONSTRAINT "publications_recurrence_run_count_valid" CHECK("recurrence_run_count" >= 0),
	CONSTRAINT "publications_recurrence_active_valid" CHECK("recurrence_active" in (0, 1))
);

INSERT INTO "publications_new" SELECT * FROM "publications";

DROP TABLE "publications";

ALTER TABLE "publications_new" RENAME TO "publications";

CREATE INDEX "publications_channel_planning_at_idx" ON "publications" ("channel_id", coalesce("published_at", "scheduled_at", "updated_at"));

CREATE INDEX "publications_channel_state_published_at_idx" ON "publications" ("channel_id","state","published_at");

CREATE INDEX "publications_project_id_channel_id_idx" ON "publications" ("project_id","channel_id");

CREATE INDEX "publications_project_id_created_by_actor_id_idx" ON "publications" ("project_id","created_by_actor_id");

CREATE UNIQUE INDEX "publications_project_id_id_uidx" ON "publications" ("project_id","id");

CREATE INDEX "publications_project_id_post_id_idx" ON "publications" ("project_id","post_id");

CREATE INDEX "publications_project_id_published_by_actor_id_idx" ON "publications" ("project_id","published_by_actor_id");

CREATE INDEX "publications_project_id_scheduled_by_actor_id_idx" ON "publications" ("project_id","scheduled_by_actor_id");

CREATE INDEX "publications_project_id_state_changed_by_actor_id_idx" ON "publications" ("project_id","state_changed_by_actor_id");

CREATE INDEX "publications_state_scheduled_at_idx" ON "publications" ("state","scheduled_at");

CREATE INDEX "publications_project_state_scheduled_idx" ON "publications" ("project_id", "state", "scheduled_at");

CREATE INDEX "publications_project_state_published_idx" ON "publications" ("project_id", "state", "published_at");

CREATE INDEX "publications_project_created_idx" ON "publications" ("project_id", "created_at" DESC, "id");

CREATE INDEX "publications_project_counts_idx" ON "publications" ("project_id", "state", "delivery_mode", "review_state", "post_id", "scheduled_at", "id");

CREATE TRIGGER publications_retirement_insert BEFORE INSERT ON publications
WHEN NEW.state IN ('draft', 'planned', 'scheduled', 'ready') AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(ABORT, 'resource_read_only'); END;

CREATE TRIGGER publications_retirement_update BEFORE UPDATE ON publications
WHEN OLD.state <> 'publishing' AND NEW.state IN ('draft', 'planned', 'scheduled', 'ready') AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(ABORT, 'resource_read_only'); END;

CREATE TRIGGER shared_channels_publication_admission BEFORE INSERT ON publications
WHEN NOT EXISTS (SELECT 1 FROM project_channel_attachments a WHERE a.project_id=NEW.project_id AND a.channel_id=NEW.channel_id AND a.state='active')
BEGIN SELECT RAISE(ABORT,'channel_detached'); END;

CREATE TRIGGER manual_channel_publication_insert BEFORE INSERT ON publications
WHEN NEW.delivery_mode = 'automatic'
 AND EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot publish automatically'); END;

CREATE TRIGGER manual_channel_publication_update BEFORE UPDATE OF delivery_mode, channel_id ON publications
WHEN NEW.delivery_mode = 'automatic'
 AND EXISTS (SELECT 1 FROM channels WHERE id = NEW.channel_id AND execution_mode = 'manual')
BEGIN SELECT RAISE(ABORT, 'A channel published by hand cannot publish automatically'); END;

CREATE TRIGGER publication_moves_same_post BEFORE INSERT ON publication_moves
WHEN (SELECT post_id FROM publications WHERE project_id=NEW.project_id AND id=NEW.source_publication_id)
    IS NOT (SELECT post_id FROM publications WHERE project_id=NEW.project_id AND id=NEW.destination_publication_id)
BEGIN SELECT RAISE(ABORT,'A publication move must retain its source post'); END;

CREATE TRIGGER shared_channels_jobs_effect_admission BEFORE UPDATE OF effect_started_at ON jobs
WHEN OLD.effect_started_at IS NULL AND NEW.effect_started_at IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM publications p JOIN project_channel_attachments a ON a.project_id=p.project_id AND a.channel_id=p.channel_id
 WHERE p.project_id=NEW.project_id AND p.id=NEW.publication_id AND a.state='active'
)
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER shared_channels_publication_comment_replies_effect_admission BEFORE UPDATE OF effect_started_at ON publication_comment_replies
WHEN OLD.effect_started_at IS NULL AND NEW.effect_started_at IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM publications p JOIN project_channel_attachments a ON a.project_id=p.project_id AND a.channel_id=p.channel_id
 WHERE p.project_id=NEW.project_id AND p.id=NEW.publication_id AND a.state='active'
)
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER shared_channels_publication_first_comments_effect_admission BEFORE UPDATE OF effect_started_at ON publication_first_comments
WHEN OLD.effect_started_at IS NULL AND NEW.effect_started_at IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM publications p JOIN project_channel_attachments a ON a.project_id=p.project_id AND a.channel_id=p.channel_id
 WHERE p.project_id=NEW.project_id AND p.id=NEW.publication_id AND a.state='active'
)
BEGIN SELECT RAISE(IGNORE); END;

-- postdot:postgres
ALTER TABLE "publications" DROP CONSTRAINT "publications_state_valid";

ALTER TABLE "publications" ADD CONSTRAINT "publications_state_valid" CHECK("publications"."state" in ('draft', 'planned', 'scheduled', 'ready', 'publishing', 'published', 'failed', 'ambiguous', 'cancelled'));

ALTER TABLE "publications" DROP CONSTRAINT "publications_scheduled_state_has_time";

ALTER TABLE "publications" ADD CONSTRAINT "publications_scheduled_state_has_time" CHECK(("publications"."state" <> 'scheduled' and "publications"."state" <> 'planned') or "publications"."scheduled_at" is not null);

ALTER TABLE "publications" DROP CONSTRAINT "publications_scheduled_target_valid";

ALTER TABLE "publications" ADD CONSTRAINT "publications_scheduled_target_valid" CHECK(("publications"."state" <> 'scheduled' and "publications"."state" <> 'planned') or "publications"."target_revision_id" is not null);

CREATE OR REPLACE FUNCTION publications_retirement_insert_fn() returns trigger language plpgsql as $$
begin
    if NEW.state IN ('draft', 'planned', 'scheduled', 'ready') AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) then
        raise exception 'resource_read_only';
    end if;
    return new;
end
$$;

CREATE OR REPLACE FUNCTION publications_retirement_update_fn() returns trigger language plpgsql as $$
begin
    if OLD.state <> 'publishing' AND NEW.state IN ('draft', 'planned', 'scheduled', 'ready') AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) then
        raise exception 'resource_read_only';
    end if;
    return new;
end
$$;
