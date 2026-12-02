-- postdot:common
CREATE TABLE "assistant_memories" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"project_id" text,
	"topic" text NOT NULL,
	"statement" text NOT NULL,
	"channel_ids" text,
	"expires_at" bigint,
	"basis_message_id" text,
	"basis" text,
	"source" text NOT NULL,
	"source_ref" text,
	"revision" integer NOT NULL DEFAULT 1,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "assistant_memories_topic_valid" CHECK("topic" IN ('language', 'tone', 'length', 'format', 'audience', 'channels', 'scheduling', 'workflow', 'other')),
	CONSTRAINT "assistant_memories_source_valid" CHECK("source" IN ('assistant', 'studio', 'api')),
	CONSTRAINT "assistant_memories_statement_length" CHECK(length("statement") BETWEEN 1 AND 200),
	CONSTRAINT "assistant_memories_basis_length" CHECK("basis" IS NULL OR length("basis") <= 300),
	CONSTRAINT "assistant_memories_channels_scoped" CHECK("channel_ids" IS NULL OR "project_id" IS NOT NULL),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "assistant_memories_scope_idx" ON "assistant_memories" ("user_id", "project_id");
CREATE INDEX "assistant_memories_expiry_idx" ON "assistant_memories" ("expires_at");
CREATE INDEX "assistant_memories_project_idx" ON "assistant_memories" ("project_id");

CREATE TABLE "assistant_memory_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"enabled" integer NOT NULL DEFAULT 0,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "assistant_memory_settings_enabled_valid" CHECK("enabled" IN (0, 1)),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_enabled" integer NOT NULL DEFAULT 0;
ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_max_entries_all" integer NOT NULL DEFAULT 20;
ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_max_entries_project" integer NOT NULL DEFAULT 20;
ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_max_characters_all" integer NOT NULL DEFAULT 1600;
ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_max_characters_project" integer NOT NULL DEFAULT 1600;
