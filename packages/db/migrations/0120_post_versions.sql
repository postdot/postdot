-- Versions of a post to choose from, and how a project speaks (ADR-120).
--
-- `post_versions` holds the versions a bot or the Assistant proposed. Only the taken one is a draft
-- of the project; `chosen` is its position. `wanted` is a choice under way: a server that stops in
-- the middle leaves enough to finish it. `made` tells a post made for the set from one that was
-- there before. `dot_id` names the bot that proposed them.
-- `voice_notes` is what the project may keep of how it speaks: one sentence for each way, with the
-- posts it comes from, and the answer. A refusal stays, so the same way is not proposed again.
-- `previous` is the guideline a language took the place of, to put it back.
-- `origins` on a guideline lists the posts it comes from.
--
-- Expand-only: older releases ignore these tables and this column.

-- postdot:common
ALTER TABLE "project_guidelines" ADD COLUMN "origins" text;

CREATE TABLE "post_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"dot_id" text,
	"subject" text NOT NULL,
	"channels" text NOT NULL,
	"media" text NOT NULL,
	"versions" text NOT NULL,
	"post_id" text,
	"publications" text NOT NULL DEFAULT '{}',
	"made" integer NOT NULL DEFAULT 0,
	"chosen" integer,
	"way" text,
	"chosen_at" bigint,
	"left_at" bigint,
	"wanted" text,
	"wanted_until" bigint,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null
);
CREATE INDEX "post_versions_project_idx" ON "post_versions" ("project_id", "chosen_at");

CREATE TABLE "voice_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"way" text NOT NULL,
	"statement" text NOT NULL,
	"origins" text NOT NULL,
	"state" text NOT NULL,
	"guideline_id" text,
	"guideline_revision" integer,
	"previous" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "voice_notes_kind_valid" CHECK("kind" IN ('way', 'language')),
	CONSTRAINT "voice_notes_state_valid" CHECK("state" IN ('waiting', 'kept', 'refused')),
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX "voice_notes_project_idx" ON "voice_notes" ("project_id", "kind", "way");
