-- Unified project inbox.
--
-- A comment arrives inside a per-publication snapshot. Reading every comment of a
-- project would otherwise mean opening each published publication one by one and
-- parsing its snapshot. This table keeps one row per readable comment, written
-- whenever a snapshot is refreshed, so the project inbox reads one indexed range
-- per page instead of a JSON parse per publication.
--
-- Rows are replaced per publication on every snapshot write and cascade with the
-- publication. `publication_comment_replies` answers reply state through
-- `parent_uri`, so the replied flag is never duplicated here, and the provider is
-- the channel's own profile read at query time. Expand-only: older releases
-- ignore the table.

-- postdot:common
CREATE TABLE "project_inbox_comments" (
	"project_id" text NOT NULL,
	"publication_id" text NOT NULL,
	"comment_uri" text NOT NULL,
	"parent_uri" text,
	"depth" bigint DEFAULT 0 NOT NULL,
	"author_handle" text,
	"body" text NOT NULL,
	"published_at" bigint NOT NULL,
	"can_reply" bigint DEFAULT 0 NOT NULL,
	"external_url" text,
	"fetched_at" bigint NOT NULL,
	PRIMARY KEY ("project_id", "publication_id", "comment_uri"),
	FOREIGN KEY ("project_id","publication_id") REFERENCES "publications"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "project_inbox_comments_body_nonblank" CHECK (length(trim("body")) > 0),
	CONSTRAINT "project_inbox_comments_published_at_nonnegative" CHECK ("published_at" >= 0),
	CONSTRAINT "project_inbox_comments_depth_valid" CHECK ("depth" >= 0),
	CONSTRAINT "project_inbox_comments_can_reply_valid" CHECK ("can_reply" in (0, 1))
);

-- Ascending keys serve the newest-first read too: an index scan runs backwards.
CREATE INDEX "project_inbox_comments_recent" ON "project_inbox_comments" ("project_id","published_at","comment_uri");

CREATE INDEX "project_inbox_comments_publication" ON "project_inbox_comments" ("project_id","publication_id");

CREATE INDEX "publication_comment_replies_parent" ON "publication_comment_replies" ("project_id","publication_id","parent_uri");

-- The attempt that last filled a snapshot's inbox rows. A null value marks a
-- snapshot written before the inbox existed, so its rows are indexed once on the
-- next read; the same value as last_attempt_at means the rows are current, even
-- when the snapshot held no readable comment.
ALTER TABLE "publication_comment_snapshots" ADD COLUMN "inbox_indexed_at" bigint;
