-- Marketing tools (research lot): an opt-in mode per project that adds link
-- tracking and campaigns. Everything is off by default and invisible until a
-- project editor or a workspace manager turns "Marketing tools" on in the
-- project settings; the write path validates every value, and older releases
-- ignore the new columns and table (expand-only).
--
-- `projects.marketing_enabled` is the mode switch (0 off, 1 on). When it is 0
-- the campaign routes answer not found and no link is tracked at publish time.
--
-- `campaigns` is a lightweight label on posts: a name unique per project, an
-- optional color and an optional date range. No budgets, no goals, no CRM
-- fields. Deleting a campaign unassigns its posts (`on delete set null`).
--
-- `posts.campaign_id` assigns a post to a campaign; the campaign name feeds
-- utm_campaign at publish time. `posts.utm_opt_out` is the per-post opt-out
-- from link tracking; it is always 0 unless a person sets it.

-- postdot:common
ALTER TABLE "projects" ADD "marketing_enabled" bigint DEFAULT 0 NOT NULL;

CREATE TABLE "campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"starts_at" bigint,
	"ends_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "campaigns_name_valid" CHECK(length(trim("name")) > 0 and length("name") <= 120),
	CONSTRAINT "campaigns_color_valid" CHECK("color" is null or length("color") <= 40),
	CONSTRAINT "campaigns_range_valid" CHECK("starts_at" is null or "ends_at" is null or "ends_at" > "starts_at")
);

CREATE UNIQUE INDEX "campaigns_project_name_uidx" ON "campaigns" ("project_id", "name");

CREATE INDEX "campaigns_project_range_idx" ON "campaigns" ("project_id", "starts_at", "ends_at");

-- postdot:sqlite
ALTER TABLE "posts" ADD "campaign_id" text REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "posts" ADD "utm_opt_out" bigint DEFAULT 0 NOT NULL;

-- postdot:postgres
ALTER TABLE "posts" ADD "campaign_id" text REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "posts" ADD "utm_opt_out" bigint DEFAULT 0 NOT NULL;

-- postdot:common
CREATE INDEX "posts_project_campaign_idx" ON "posts" ("project_id", "campaign_id");
