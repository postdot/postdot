-- Comment threads on posts (lot: teams work on drafts together). One flat
-- thread per post; a row scoped to a publication comments on that channel
-- version, a null publication_id comments on the whole post. Members comment
-- as their project actor; external reviewers comment through a review link
-- as reviewer actors, with the reviewer name snapshotted for display.
-- Mentions are the project user ids the author chose, named by the API layer
-- after checking membership; notifications read them from the audit event
-- this table's writes record. Expand-only: the previous release ignores the
-- new table.

-- postdot:common
CREATE UNIQUE INDEX "publication_approval_review_links_project_id_id_uidx" ON "publication_approval_review_links" ("project_id","id");

CREATE TABLE "post_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"post_id" text NOT NULL,
	"publication_id" text,
	"author_actor_id" text NOT NULL,
	"author_user_id" text,
	"review_link_id" text,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	"mention_user_ids" text NOT NULL DEFAULT '[]',
	"resolved_at" bigint,
	"resolved_by_actor_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","post_id") REFERENCES "posts"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","publication_id") REFERENCES "publications"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","author_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","review_link_id") REFERENCES "publication_approval_review_links"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "post_comments_body_valid" CHECK(length(trim("body")) > 0 and length("body") <= 2000),
	CONSTRAINT "post_comments_author_valid" CHECK(("author_user_id" is not null and "review_link_id" is null) or ("author_user_id" is null and "review_link_id" is not null)),
	CONSTRAINT "post_comments_mentions_valid" CHECK(json_valid("mention_user_ids") and json_type("mention_user_ids") = 'array')
);

CREATE INDEX "post_comments_project_post_idx" ON "post_comments" ("project_id","post_id","created_at");

CREATE INDEX "post_comments_project_publication_idx" ON "post_comments" ("project_id","publication_id");
