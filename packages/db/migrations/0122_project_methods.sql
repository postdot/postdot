-- Methods: ways of going about a post that a project keeps (ADR-122).
--
-- `project_methods` holds each method of a project, whatever it comes from. `key` names one of
-- those Postdot comes with; its text stays in the code. A refusal and a removal stay as rows, so
-- the same method is not proposed again. `portraits` is what was understood of the accounts it was
-- drawn from. `trial` is the same post without and with it.
-- `method_readings` is what was read in public of an account, with the figures counted then. Its
-- posts serve to compare what is written afterwards; it leaves with its method.
-- `method_id` on versions marks the two texts of a trial, which say nothing about a voice.
--
-- Expand-only: older releases ignore these tables and this column.

-- postdot:common
ALTER TABLE "post_versions" ADD COLUMN "method_id" text;

CREATE TABLE "project_methods" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"dot_id" text,
	"key" text,
	"origin" text NOT NULL,
	"name" text NOT NULL,
	"serves" text NOT NULL,
	"lines" text NOT NULL,
	"state" text NOT NULL,
	"portraits" text NOT NULL DEFAULT '[]',
	"trial" text,
	"revision" integer NOT NULL DEFAULT 1,
	"created_by" text,
	"decided_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "project_methods_origin_valid" CHECK("origin" IN ('postdot', 'accounts', 'project', 'person')),
	CONSTRAINT "project_methods_state_valid" CHECK("state" IN ('waiting', 'kept', 'refused', 'removed')),
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("decided_by") REFERENCES "user"("id") ON DELETE set null
);
CREATE INDEX "project_methods_project_idx" ON "project_methods" ("project_id", "state");
CREATE UNIQUE INDEX "project_methods_key_idx" ON "project_methods" ("project_id", "key");

CREATE TABLE "method_readings" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"method_id" text,
	"name" text NOT NULL,
	"network" text NOT NULL,
	"place" text,
	"url" text,
	"figures" text NOT NULL,
	"posts" text NOT NULL,
	"read_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("method_id") REFERENCES "project_methods"("id") ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX "method_readings_project_idx" ON "method_readings" ("project_id", "method_id");
