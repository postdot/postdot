-- Post assignee and post-level tags. The assignee is a project member's user
-- id (membership is checked by the store; the column stays plain text so a
-- removed member reads back as unassigned). Post tags mirror publication
-- tags so a destination-less post (an idea) can carry tags before it has
-- publications; converting it to a post copies them onto its publications.

-- postdot:common
ALTER TABLE "posts" ADD COLUMN "assignee_user_id" text;

CREATE INDEX "posts_project_assignee_idx" ON "posts" ("project_id", "assignee_user_id");

CREATE TABLE "post_tags" (
	"project_id" text NOT NULL,
	"post_id" text NOT NULL,
	"tag_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	PRIMARY KEY("project_id", "post_id", "tag_id"),
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","post_id") REFERENCES "posts"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","tag_id") REFERENCES "project_tags"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "post_tags_post_id_nonblank" CHECK(length(trim("post_tags"."post_id")) > 0),
	CONSTRAINT "post_tags_tag_id_nonblank" CHECK(length(trim("post_tags"."tag_id")) > 0)
);

CREATE INDEX "post_tags_project_post_idx" ON "post_tags" ("project_id", "post_id");

CREATE INDEX "post_tags_project_tag_idx" ON "post_tags" ("project_id", "tag_id");
