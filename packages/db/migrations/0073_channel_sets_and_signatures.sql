-- Channel sets and signatures: named groups of a project's channels the composer applies in
-- one click, and short reusable text a new post can start from.
--
-- `project_channel_sets` keeps the chosen channel ids as a JSON array, the same shape
-- `project_guidelines` uses. A set keeps the id of a channel that is later archived or
-- unshared: applying the set skips that channel, and attaching it again brings it back, so
-- the stored list is never rewritten behind the owner's back.
--
-- `project_signatures` holds short reusable text such as hashtags or a sign-off. At most one
-- row per project carries is_default = 1, enforced by a partial unique index on both engines;
-- the service clears the previous default inside the same transaction that sets a new one.
--
-- Expand-only: older releases ignore both new tables, which is the safe direction for a
-- rolling upgrade.

-- postdot:common
CREATE TABLE "project_channel_sets" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"channel_ids" text NOT NULL,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"updated_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "project_channel_sets_name_length" CHECK(length("name") BETWEEN 1 AND 60),
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "project_channel_sets_project_idx" ON "project_channel_sets" ("project_id");

CREATE TABLE "project_signatures" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"text" text NOT NULL,
	"is_default" integer NOT NULL DEFAULT 0,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"updated_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "project_signatures_text_length" CHECK(length("text") BETWEEN 1 AND 280),
	CONSTRAINT "project_signatures_is_default_valid" CHECK("is_default" IN (0, 1)),
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "project_signatures_project_idx" ON "project_signatures" ("project_id");

CREATE UNIQUE INDEX "project_signatures_one_default" ON "project_signatures" ("project_id") WHERE "is_default" = 1;
