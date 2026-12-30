-- Dots: companions a person creates, and what each one remembers (ADR-117).
--
-- A dot belongs to one person and is never shared. Its memory is made of entries: one fact each,
-- with its source. An entry that is no longer true is closed and points to what took its place;
-- only the person erases one. `dot_messages` is the copy of the conversation the dot can search.
--
-- Expand-only: older releases ignore these tables.

-- postdot:common
CREATE TABLE "dots" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"face" text NOT NULL,
	"state" text NOT NULL DEFAULT 'active',
	"all_projects" integer NOT NULL DEFAULT 0,
	"learning" integer NOT NULL DEFAULT 1,
	"connection_id" text,
	"model" text,
	"memory_connection_id" text,
	"memory_model" text,
	"last_message_id" bigint NOT NULL DEFAULT 0,
	"last_person_message_id" bigint NOT NULL DEFAULT 0,
	"last_message_at" bigint NOT NULL DEFAULT 0,
	"learned_message_id" bigint NOT NULL DEFAULT 0,
	"learning_failures" integer NOT NULL DEFAULT 0,
	"event_sequence" bigint NOT NULL DEFAULT 0,
	"memory_changed_at" bigint NOT NULL DEFAULT 0,
	"tidied_at" bigint NOT NULL DEFAULT 0,
	"working_until" bigint NOT NULL DEFAULT 0,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "dots_name_nonblank" CHECK(length(trim("name")) > 0),
	CONSTRAINT "dots_face_nonblank" CHECK(length(trim("face")) > 0),
	CONSTRAINT "dots_state_valid" CHECK("state" IN ('active', 'paused')),
	CONSTRAINT "dots_all_projects_valid" CHECK("all_projects" IN (0, 1)),
	CONSTRAINT "dots_learning_valid" CHECK("learning" IN (0, 1)),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dots_user_idx" ON "dots" ("user_id");

CREATE TABLE "dot_projects" (
	"dot_id" text NOT NULL,
	"project_id" text NOT NULL,
	PRIMARY KEY("dot_id", "project_id"),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_projects_project_idx" ON "dot_projects" ("project_id");

-- `author` says whose words the direction holds: written by the person, taken from what they said,
-- or proposed by the dot.
CREATE TABLE "dot_directions" (
	"dot_id" text NOT NULL,
	"project_id" text NOT NULL,
	"statement" text NOT NULL,
	"author" text NOT NULL,
	"message_id" bigint,
	"quote" text,
	"updated_at" bigint NOT NULL,
	PRIMARY KEY("dot_id", "project_id"),
	CONSTRAINT "dot_directions_statement_length" CHECK(length("statement") BETWEEN 1 AND 500),
	CONSTRAINT "dot_directions_author_valid" CHECK("author" IN ('person', 'message', 'dot')),
	CONSTRAINT "dot_directions_quote_complete" CHECK("author" <> 'message' OR ("message_id" IS NOT NULL AND "quote" IS NOT NULL)),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_directions_project_idx" ON "dot_directions" ("project_id");

CREATE TABLE "dot_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"dot_id" text NOT NULL,
	"project_id" text,
	"kind" text NOT NULL,
	"statement" text NOT NULL,
	"private" integer NOT NULL DEFAULT 0,
	"private_terms" text,
	"since" bigint NOT NULL,
	"expires_at" bigint,
	"source" text NOT NULL,
	"message_id" bigint,
	"message_at" bigint,
	"quote" text,
	"asked_message_id" bigint,
	"asked_quote" text,
	"event_id" text,
	"subject" text,
	"confirmed_at" bigint,
	"disputed_at" bigint,
	"closed_at" bigint,
	"closed_as" text,
	"replaced_by" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "dot_entries_kind_valid" CHECK("kind" IN ('about', 'preference', 'decision', 'promise', 'result')),
	CONSTRAINT "dot_entries_statement_length" CHECK(length("statement") BETWEEN 1 AND 300),
	CONSTRAINT "dot_entries_private_valid" CHECK("private" IN (0, 1)),
	CONSTRAINT "dot_entries_source_valid" CHECK("source" IN ('message', 'event', 'person')),
	CONSTRAINT "dot_entries_source_complete" CHECK(("source" <> 'message' OR ("message_id" IS NOT NULL AND "message_at" IS NOT NULL AND "quote" IS NOT NULL)) AND ("source" <> 'event' OR "event_id" IS NOT NULL)),
	CONSTRAINT "dot_entries_asked_complete" CHECK(("asked_message_id" IS NULL) = ("asked_quote" IS NULL)),
	CONSTRAINT "dot_entries_closed_as_valid" CHECK(("closed_at" IS NULL AND "closed_as" IS NULL) OR ("closed_at" IS NOT NULL AND "closed_as" IN ('replaced', 'corrected', 'over', 'expired', 'dropped', 'tidied'))),
	CONSTRAINT "dot_entries_replaced_is_closed" CHECK("replaced_by" IS NULL OR "closed_at" IS NOT NULL),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("replaced_by") REFERENCES "dot_entries"("id") ON UPDATE no action ON DELETE set null DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_entries_live_idx" ON "dot_entries" ("dot_id", "closed_at");
CREATE INDEX "dot_entries_project_idx" ON "dot_entries" ("project_id");
CREATE INDEX "dot_entries_replaced_idx" ON "dot_entries" ("replaced_by");
CREATE UNIQUE INDEX "dot_entries_event_idx" ON "dot_entries" ("dot_id", "event_id");

CREATE TABLE "dot_messages" (
	"dot_id" text NOT NULL,
	"message_id" bigint NOT NULL,
	"project_id" text,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"terms" text NOT NULL,
	"said_at" bigint NOT NULL,
	PRIMARY KEY("dot_id", "message_id"),
	CONSTRAINT "dot_messages_author_valid" CHECK("author" IN ('person', 'dot')),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_messages_said_idx" ON "dot_messages" ("dot_id", "said_at");
CREATE INDEX "dot_messages_project_idx" ON "dot_messages" ("project_id");

-- postdot:sqlite
CREATE VIRTUAL TABLE dot_messages_fts USING fts5(
    terms, content='dot_messages', tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER dot_messages_fts_insert AFTER INSERT ON dot_messages BEGIN
    INSERT INTO dot_messages_fts (rowid, terms) VALUES (new.rowid, new.terms);
END;

CREATE TRIGGER dot_messages_fts_delete AFTER DELETE ON dot_messages BEGIN
    INSERT INTO dot_messages_fts (dot_messages_fts, rowid, terms)
    VALUES ('delete', old.rowid, old.terms);
END;

-- postdot:postgres
CREATE INDEX dot_messages_fts_idx ON dot_messages USING gin (to_tsvector('simple', terms));
