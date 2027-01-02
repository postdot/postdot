-- Dots: companions a person creates, and what each one remembers (ADR-117).
--
-- A dot belongs to one person and is never shared. Its memory is made of entries: one fact each,
-- with its source. An entry that is no longer true is closed and points to what took its place;
-- only the person erases one. `dot_messages` is the copy of the conversation the dot can search.
--
-- Its life (ADR-118): `dot_lines` is the conversation itself, `dot_turns` each time it worked,
-- `dot_happenings` what waits for its next turn, `dot_wakeups` and `dot_watches` what wakes it,
-- `dot_cards` what it asked and `dot_deliveries` what left for the phone or the other channels.
--
-- Expand-only: older releases ignore these tables, and the column that says whether an administrator
-- ever decided about memory.

-- postdot:common
ALTER TABLE "installation_assistant_config" ADD COLUMN "memory_chosen" integer NOT NULL DEFAULT 0;
UPDATE "installation_assistant_config" SET "memory_chosen" = 1 WHERE "memory_enabled" = 1;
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
	"manner" text,
	"reasoning_level" text,
	"conversation_id" text,
	"conversation_from" bigint NOT NULL DEFAULT 0,
	"conversation_stale" integer NOT NULL DEFAULT 0,
	"last_line_id" bigint NOT NULL DEFAULT 0,
	"heard_line_id" bigint NOT NULL DEFAULT 0,
	"answered_at" bigint NOT NULL DEFAULT 0,
	"read_line_id" bigint NOT NULL DEFAULT 0,
	"picture" text,
	"turn_id" text,
	"turn_until" bigint NOT NULL DEFAULT 0,
	"time_zone" text,
	"quiet_from" integer DEFAULT 1260,
	"quiet_to" integer DEFAULT 480,
	"channels" text,
	"monthly_tokens" bigint DEFAULT 2000000,
	"ceiling_told_at" bigint NOT NULL DEFAULT 0,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "dots_name_nonblank" CHECK(length(trim("name")) > 0),
	CONSTRAINT "dots_face_nonblank" CHECK(length(trim("face")) > 0),
	CONSTRAINT "dots_state_valid" CHECK("state" IN ('active', 'paused')),
	CONSTRAINT "dots_all_projects_valid" CHECK("all_projects" IN (0, 1)),
	CONSTRAINT "dots_learning_valid" CHECK("learning" IN (0, 1)),
	CONSTRAINT "dots_quiet_valid" CHECK(("quiet_from" IS NULL AND "quiet_to" IS NULL) OR ("quiet_from" BETWEEN 0 AND 1439 AND "quiet_to" BETWEEN 0 AND 1439)),
	CONSTRAINT "dots_monthly_tokens_valid" CHECK("monthly_tokens" IS NULL OR "monthly_tokens" >= 0),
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

-- One time the dot worked. `kind` says who started it; what it read is attached to it.
CREATE TABLE "dot_turns" (
	"id" text PRIMARY KEY NOT NULL,
	"dot_id" text NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL DEFAULT 'running',
	"heard_line_id" bigint NOT NULL,
	"conversation_id" text,
	"outside" integer NOT NULL DEFAULT 0,
	"attempts" integer NOT NULL DEFAULT 0,
	"tokens" bigint NOT NULL DEFAULT 0,
	"started_at" bigint NOT NULL,
	"ended_at" bigint,
	CONSTRAINT "dot_turns_kind_valid" CHECK("kind" IN ('first', 'person', 'wake', 'event')),
	CONSTRAINT "dot_turns_state_valid" CHECK("state" IN ('running', 'done', 'stopped', 'failed')),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_turns_dot_idx" ON "dot_turns" ("dot_id", "started_at");

-- An action that waits for the person, for as long as it takes. `snapshot` is what it was shown
-- with: when the answer comes, what changed since stops it.
CREATE TABLE "dot_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"dot_id" text NOT NULL,
	"project_id" text NOT NULL,
	"turn_id" text,
	"tool" text NOT NULL,
	"arguments" text NOT NULL,
	"snapshot" text NOT NULL,
	"remember" text,
	"state" text NOT NULL DEFAULT 'waiting',
	"answer" text,
	"created_at" bigint NOT NULL,
	"decided_at" bigint,
	CONSTRAINT "dot_cards_state_valid" CHECK("state" IN ('waiting', 'running', 'done', 'failed', 'refused', 'withdrawn')),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_cards_dot_idx" ON "dot_cards" ("dot_id", "state");
CREATE INDEX "dot_cards_project_idx" ON "dot_cards" ("project_id");

-- The conversation as the person reads it. `cause` is what woke the dot, shown above its message.
CREATE TABLE "dot_lines" (
	"dot_id" text NOT NULL,
	"id" bigint NOT NULL,
	"kind" text NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"cause" text,
	"project_id" text,
	"turn_id" text,
	"card_id" text,
	"call_id" text,
	"made" text,
	"said_at" bigint NOT NULL,
	PRIMARY KEY("dot_id", "id"),
	CONSTRAINT "dot_lines_kind_valid" CHECK("kind" IN ('said', 'card', 'did', 'notice')),
	CONSTRAINT "dot_lines_author_valid" CHECK("author" IN ('person', 'dot', 'postdot')),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("card_id") REFERENCES "dot_cards"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_lines_project_idx" ON "dot_lines" ("project_id");
CREATE INDEX "dot_lines_card_idx" ON "dot_lines" ("card_id");
CREATE UNIQUE INDEX "dot_lines_call_idx" ON "dot_lines" ("dot_id", "turn_id", "call_id");

-- What happened and waits for a turn. The id names the happening, so it is kept once.
CREATE TABLE "dot_happenings" (
	"dot_id" text NOT NULL,
	"id" text NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"outside" text,
	"happened_at" bigint NOT NULL,
	"turn_id" text,
	PRIMARY KEY("dot_id", "id"),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_happenings_waiting_idx" ON "dot_happenings" ("turn_id", "happened_at");
CREATE INDEX "dot_happenings_project_idx" ON "dot_happenings" ("project_id");

CREATE TABLE "dot_wakeups" (
	"id" text PRIMARY KEY NOT NULL,
	"dot_id" text NOT NULL,
	"rhythm" text NOT NULL,
	"minute" integer NOT NULL,
	"weekday" integer,
	"why" text NOT NULL,
	"next_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "dot_wakeups_rhythm_valid" CHECK("rhythm" IN ('once', 'daily', 'weekly')),
	CONSTRAINT "dot_wakeups_minute_valid" CHECK("minute" BETWEEN 0 AND 1439),
	CONSTRAINT "dot_wakeups_weekday_valid" CHECK(("rhythm" = 'weekly') = ("weekday" IS NOT NULL)),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_wakeups_dot_idx" ON "dot_wakeups" ("dot_id");
CREATE INDEX "dot_wakeups_due_idx" ON "dot_wakeups" ("next_at");

-- No project means every project of the dot. `seen_from` is where it starts: what came before the
-- watch is not news.
CREATE TABLE "dot_watches" (
	"id" text PRIMARY KEY NOT NULL,
	"dot_id" text NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"feed_id" text,
	"after_hours" integer,
	"why" text NOT NULL,
	"seen_from" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "dot_watches_kind_valid" CHECK("kind" IN ('comment', 'published', 'failed', 'results', 'article')),
	CONSTRAINT "dot_watches_after_valid" CHECK(("kind" = 'results') = ("after_hours" IS NOT NULL)),
	FOREIGN KEY ("dot_id") REFERENCES "dots"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("feed_id") REFERENCES "project_feeds"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_watches_dot_idx" ON "dot_watches" ("dot_id");
CREATE INDEX "dot_watches_project_idx" ON "dot_watches" ("project_id");
CREATE INDEX "dot_watches_feed_idx" ON "dot_watches" ("feed_id");

CREATE TABLE "dot_deliveries" (
	"dot_id" text NOT NULL,
	"line_id" bigint NOT NULL,
	"channel" text NOT NULL,
	"state" text NOT NULL DEFAULT 'pending',
	"attempts" integer NOT NULL DEFAULT 0,
	"next_at" bigint NOT NULL,
	"error" text,
	PRIMARY KEY("dot_id", "line_id", "channel"),
	CONSTRAINT "dot_deliveries_state_valid" CHECK("state" IN ('pending', 'sending', 'sent', 'read', 'failed')),
	FOREIGN KEY ("dot_id", "line_id") REFERENCES "dot_lines"("dot_id", "id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE
);

CREATE INDEX "dot_deliveries_due_idx" ON "dot_deliveries" ("state", "next_at");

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
