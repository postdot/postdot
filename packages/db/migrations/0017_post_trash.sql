-- Deleting a post moves it to a trash (ADR-107): the post keeps its row and its publications until
-- the retention period ends or a project owner deletes it forever. Expand-only: the previous release
-- ignores the new columns and the new table.

-- postdot:common
ALTER TABLE "posts" ADD "deleted_at" bigint;

ALTER TABLE "posts" ADD "deleted_by_actor_id" text;

CREATE INDEX "posts_project_id_deleted_at_idx" ON "posts" ("project_id","deleted_at");

-- The first project policy setting: whether editors may remove posts with a published channel.
ALTER TABLE "projects" ADD "editors_remove_published_posts" bigint DEFAULT 0 NOT NULL;

CREATE TABLE "installation_trash_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"post_retention_days" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_trash_settings_singleton" CHECK("id" = 'default'),
	CONSTRAINT "installation_trash_settings_post_retention_days_valid" CHECK("post_retention_days" between 1 and 3650)
);
