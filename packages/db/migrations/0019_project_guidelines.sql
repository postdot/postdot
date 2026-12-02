-- postdot:common
CREATE TABLE "project_guidelines" (
	"id" text PRIMARY KEY NOT NULL,
	"created_by" text,
	"updated_by" text,
	"project_id" text NOT NULL,
	"topic" text NOT NULL,
	"statement" text NOT NULL,
	"channel_ids" text,
	"basis_message_id" text,
	"basis" text,
	"source" text NOT NULL,
	"source_ref" text,
	"revision" integer NOT NULL DEFAULT 1,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "project_guidelines_topic_valid" CHECK("topic" IN ('language', 'tone', 'length', 'format', 'audience', 'channels', 'scheduling', 'workflow', 'other', 'emoji', 'vocabulary')),
	CONSTRAINT "project_guidelines_source_valid" CHECK("source" IN ('assistant', 'studio', 'api')),
	CONSTRAINT "project_guidelines_statement_length" CHECK(length("statement") BETWEEN 1 AND 300),
	CONSTRAINT "project_guidelines_basis_length" CHECK("basis" IS NULL OR length("basis") <= 300),
	FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("updated_by") REFERENCES "user"("id") ON DELETE set null,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "project_guidelines_project_idx" ON "project_guidelines" ("project_id");

CREATE TABLE "installation_guideline_limits" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "max_entries" integer NOT NULL CHECK ("max_entries" BETWEEN 5 AND 50),
    "max_characters" integer NOT NULL CHECK ("max_characters" BETWEEN 400 AND 4000)
);
