-- Backups made from Studio (SPEC-029).
--
-- `installation_backup_settings` holds when backups are made and how many are kept. A new
-- installation has no row and makes them every day; an installation that already has people gets
-- a row that says no, until somebody turns them on.
-- `installation_backup_bucket_settings` is where copies are sent, encrypted as one record like
-- the other installation settings.
-- `installation_events` keeps who did what to the installation itself. The audit journal belongs
-- to projects and workspaces, and a backup belongs to neither.
-- A failed backup is a notification without a project, so `notifications` accepts its kind.
-- SQLite cannot alter a CHECK constraint: the table is rebuilt as 0101 did.
--
-- Expand-only: an older release ignores the new tables and writes no new kind.

-- postdot:common
CREATE TABLE "installation_backup_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"automatic" integer NOT NULL,
	"hour" integer NOT NULL,
	"time_zone" text,
	"keep_count" integer NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_backup_settings_singleton" CHECK("id" = 'default'),
	CONSTRAINT "installation_backup_settings_automatic_valid" CHECK("automatic" IN (0, 1)),
	CONSTRAINT "installation_backup_settings_hour_valid" CHECK("hour" BETWEEN 0 AND 23),
	CONSTRAINT "installation_backup_settings_keep_count_valid" CHECK("keep_count" IN (7, 14, 30))
);

INSERT INTO "installation_backup_settings" ("id", "automatic", "hour", "time_zone", "keep_count", "updated_at")
    SELECT 'default', 0, 4, NULL, 7, 0 WHERE EXISTS (SELECT 1 FROM "user");

CREATE TABLE "installation_backup_bucket_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"nonce" blob NOT NULL,
	"ciphertext" blob NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_backup_bucket_settings_singleton" CHECK("id" = 'default')
);

CREATE TABLE "installation_events" (
	"id" text PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" text,
	"actor_name" text,
	"subject" text,
	"payload_json" text DEFAULT '{}' NOT NULL,
	"occurred_at" bigint NOT NULL,
	CONSTRAINT "installation_events_action_nonblank" CHECK(length(trim("action")) > 0)
);

CREATE INDEX "installation_events_occurred_idx" ON "installation_events" ("occurred_at", "id");

-- postdot:sqlite
ALTER TABLE "notifications" RENAME TO "notifications_old";

CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text,
	"recipient_user_id" text NOT NULL,
	"recipient_actor_id" text,
	"source_event_id" text NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"read_at" bigint,
	"archived_at" bigint,
	"created_at" bigint NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","recipient_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","source_event_id") REFERENCES "audit_events"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'backup_failed')),
	CONSTRAINT "notifications_severity_valid" CHECK("notifications"."severity" in ('success', 'warning', 'error')),
	CONSTRAINT "notifications_project_actor_scope_valid" CHECK(("notifications"."project_id" is null and "notifications"."recipient_actor_id" is null)
                or ("notifications"."project_id" is not null and "notifications"."recipient_actor_id" is not null)),
	CONSTRAINT "notifications_recipient_user_nonblank" CHECK(length(trim("notifications"."recipient_user_id")) > 0),
	CONSTRAINT "notifications_subject_type_nonblank" CHECK(length(trim("notifications"."subject_type")) > 0),
	CONSTRAINT "notifications_subject_id_nonblank" CHECK(length(trim("notifications"."subject_id")) > 0),
	CONSTRAINT "notifications_title_nonblank" CHECK(length(trim("notifications"."title")) > 0),
	CONSTRAINT "notifications_body_nonblank" CHECK(length(trim("notifications"."body")) > 0),
	CONSTRAINT "notifications_read_at_valid" CHECK("notifications"."read_at" is null or "notifications"."read_at" >= "notifications"."created_at"),
	CONSTRAINT "notifications_archived_at_valid" CHECK("notifications"."archived_at" is null or "notifications"."archived_at" >= "notifications"."created_at")
);

INSERT INTO "notifications" ("id", "project_id", "recipient_user_id", "recipient_actor_id", "source_event_id", "kind", "severity", "subject_type", "subject_id", "title", "body", "read_at", "archived_at", "created_at")
    SELECT "id", "project_id", "recipient_user_id", "recipient_actor_id", "source_event_id", "kind", "severity", "subject_type", "subject_id", "title", "body", "read_at", "archived_at", "created_at" FROM "notifications_old";

DROP TABLE "notifications_old";

CREATE INDEX "notifications_user_inbox_idx" ON "notifications" ("recipient_user_id","project_id","archived_at","created_at");

CREATE UNIQUE INDEX "notifications_user_project_source_event_uidx" ON "notifications" ("recipient_user_id","project_id","source_event_id");

CREATE INDEX "notifications_user_unread_idx" ON "notifications" ("recipient_user_id","project_id","read_at","archived_at");

-- postdot:postgres
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'backup_failed'));
