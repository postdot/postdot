-- Mentions, assignments and connection alerts can be stored as notifications.
--
-- The code learned three kinds after 0077 ('post_comment_mention',
-- 'connection_needs_attention', 'post_assigned') and the CHECK constraints did
-- not. The first such event of a project was refused, and because a projection
-- goes on from its cursor, every later notification of that project waited
-- behind it. The cursors were never moved: after this migration they resume
-- where they stopped, and the notices that waited appear in the inbox.
--
-- Expand-only: the constraints accept more values than the previous release
-- writes. SQLite cannot alter a CHECK constraint, so the tables are rebuilt with
-- their data, indexes and triggers (the 0077 pattern); PostgreSQL alters them.

-- postdot:sqlite
ALTER TABLE "user_notification_preferences" RENAME TO "user_notification_preferences_old";

CREATE TABLE "user_notification_preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"event_kind" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'weekly_digest')),
	CONSTRAINT "user_notification_preferences_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_notification_preferences_enabled_valid" CHECK("enabled" in (0, 1))
);

INSERT INTO "user_notification_preferences" ("id", "user_id", "event_kind", "channel", "enabled", "created_at", "updated_at")
    SELECT "id", "user_id", "event_kind", "channel", "enabled", "created_at", "updated_at" FROM "user_notification_preferences_old";

DROP TABLE "user_notification_preferences_old";

CREATE UNIQUE INDEX "user_notification_preferences_user_event_channel_uidx" ON "user_notification_preferences" ("user_id","event_kind","channel");

ALTER TABLE "user_notification_deliveries" RENAME TO "user_notification_deliveries_old";

CREATE TABLE "user_notification_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"event_kind" text NOT NULL,
	"source_event_id" text NOT NULL,
	"project_id" text NOT NULL,
	"secret_id" text,
	"configuration_json" text NOT NULL,
	"severity" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"url_path" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt_count" bigint DEFAULT 0 NOT NULL,
	"next_attempt_at" bigint NOT NULL,
	"lease_token" text,
	"lease_expires_at" bigint,
	"effect_started_at" bigint,
	"delivered_at" bigint,
	"failed_at" bigint,
	"ambiguous_at" bigint,
	"external_id" text,
	"last_error" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"context_json" text,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","source_event_id") REFERENCES "audit_events"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_deliveries_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_notification_deliveries_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'weekly_digest')),
	CONSTRAINT "user_notification_deliveries_configuration_nonblank" CHECK(length(trim("configuration_json")) > 0),
	CONSTRAINT "user_notification_deliveries_severity_valid" CHECK("severity" in ('success', 'warning', 'error')),
	CONSTRAINT "user_notification_deliveries_subject_type_nonblank" CHECK(length(trim("subject_type")) > 0),
	CONSTRAINT "user_notification_deliveries_subject_id_nonblank" CHECK(length(trim("subject_id")) > 0),
	CONSTRAINT "user_notification_deliveries_title_nonblank" CHECK(length(trim("title")) > 0),
	CONSTRAINT "user_notification_deliveries_body_nonblank" CHECK(length(trim("body")) > 0),
	CONSTRAINT "user_notification_deliveries_url_path_nonblank" CHECK(length(trim("url_path")) > 0),
	CONSTRAINT "user_notification_deliveries_state_valid" CHECK("state" in ('pending', 'running', 'delivered', 'failed', 'ambiguous')),
	CONSTRAINT "user_notification_deliveries_attempt_count_valid" CHECK("attempt_count" >= 0),
	CONSTRAINT "user_notification_deliveries_next_attempt_valid" CHECK("next_attempt_at" >= "created_at"),
	CONSTRAINT "user_notification_deliveries_lease_valid" CHECK((
            ("lease_token" is null and "lease_expires_at" is null)
            or ("lease_token" is not null and "lease_expires_at" is not null and "lease_expires_at" >= "created_at")
        )),
	CONSTRAINT "user_notification_deliveries_terminal_time_valid" CHECK((
            ("delivered_at" is null or "delivered_at" >= "created_at")
            and ("failed_at" is null or "failed_at" >= "created_at")
            and ("ambiguous_at" is null or "ambiguous_at" >= "created_at")
        ))
);

INSERT INTO "user_notification_deliveries" ("id", "user_id", "channel", "event_kind", "source_event_id", "project_id", "secret_id", "configuration_json", "severity", "subject_type", "subject_id", "title", "body", "url_path", "state", "attempt_count", "next_attempt_at", "lease_token", "lease_expires_at", "effect_started_at", "delivered_at", "failed_at", "ambiguous_at", "external_id", "last_error", "created_at", "updated_at", "context_json")
    SELECT "id", "user_id", "channel", "event_kind", "source_event_id", "project_id", "secret_id", "configuration_json", "severity", "subject_type", "subject_id", "title", "body", "url_path", "state", "attempt_count", "next_attempt_at", "lease_token", "lease_expires_at", "effect_started_at", "delivered_at", "failed_at", "ambiguous_at", "external_id", "last_error", "created_at", "updated_at", "context_json" FROM "user_notification_deliveries_old";

DROP TABLE "user_notification_deliveries_old";

CREATE INDEX "user_notification_deliveries_due_idx" ON "user_notification_deliveries" ("state","next_attempt_at","created_at");

CREATE UNIQUE INDEX "user_notification_deliveries_user_channel_source_uidx" ON "user_notification_deliveries" ("user_id","channel","source_event_id");

CREATE INDEX "user_notification_deliveries_user_idx" ON "user_notification_deliveries" ("user_id","created_at");

CREATE TRIGGER user_notification_deliveries_lifecycle_admission BEFORE UPDATE OF state ON user_notification_deliveries
WHEN NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER user_notification_deliveries_retirement_insert BEFORE INSERT ON user_notification_deliveries
WHEN EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active')
BEGIN SELECT RAISE(IGNORE); END;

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
	CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned')),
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

ALTER TABLE "notification_preferences" RENAME TO "notification_preferences_old";

CREATE TABLE "notification_preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"recipient_actor_id" text NOT NULL,
	"kind" text NOT NULL,
	"in_app_enabled" bigint DEFAULT 1 NOT NULL,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","recipient_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "notification_preferences_kind_valid" CHECK("notification_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'))
);

INSERT INTO "notification_preferences" ("id", "project_id", "recipient_actor_id", "kind", "in_app_enabled", "created_at", "updated_at")
    SELECT "id", "project_id", "recipient_actor_id", "kind", "in_app_enabled", "created_at", "updated_at" FROM "notification_preferences_old";

DROP TABLE "notification_preferences_old";

CREATE UNIQUE INDEX "notification_preferences_recipient_kind_uidx" ON "notification_preferences" ("project_id","recipient_actor_id","kind");

ALTER TABLE "notification_subscriptions" RENAME TO "notification_subscriptions_old";

CREATE TABLE "notification_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"destination_id" text NOT NULL,
	"kind" text NOT NULL,
	"enabled" bigint DEFAULT 1 NOT NULL,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","destination_id") REFERENCES "notification_destinations"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "notification_subscriptions_kind_valid" CHECK("notification_subscriptions"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'))
);

INSERT INTO "notification_subscriptions" ("id", "project_id", "destination_id", "kind", "enabled", "created_at", "updated_at")
    SELECT "id", "project_id", "destination_id", "kind", "enabled", "created_at", "updated_at" FROM "notification_subscriptions_old";

DROP TABLE "notification_subscriptions_old";

CREATE UNIQUE INDEX "notification_subscriptions_project_destination_kind_uidx" ON "notification_subscriptions" ("project_id","destination_id","kind");

ALTER TABLE "notification_user_preferences" RENAME TO "notification_user_preferences_old";

CREATE TABLE "notification_user_preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"in_app_enabled" bigint DEFAULT 1 NOT NULL,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	CONSTRAINT "notification_user_preferences_user_nonblank" CHECK(length(trim("notification_user_preferences"."user_id")) > 0),
	CONSTRAINT "notification_user_preferences_kind_valid" CHECK("notification_user_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'))
);

INSERT INTO "notification_user_preferences" ("id", "user_id", "kind", "in_app_enabled", "created_at", "updated_at")
    SELECT "id", "user_id", "kind", "in_app_enabled", "created_at", "updated_at" FROM "notification_user_preferences_old";

DROP TABLE "notification_user_preferences_old";

CREATE UNIQUE INDEX "notification_user_preferences_user_kind_uidx" ON "notification_user_preferences" ("user_id","kind");

ALTER TABLE "notification_deliveries" RENAME TO "notification_deliveries_old";

CREATE TABLE "notification_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"destination_id" text NOT NULL,
	"secret_id" text,
	"source_event_id" text NOT NULL,
	"transport_id" text NOT NULL,
	"configuration_json" text NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt_count" bigint DEFAULT 0 NOT NULL,
	"next_attempt_at" bigint NOT NULL,
	"lease_token" text,
	"lease_expires_at" bigint,
	"effect_started_at" bigint,
	"delivered_at" bigint,
	"failed_at" bigint,
	"ambiguous_at" bigint,
	"external_id" text,
	"last_error" text,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","destination_id") REFERENCES "notification_destinations"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","destination_id","secret_id") REFERENCES "notification_destination_secrets"("project_id","destination_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","source_event_id") REFERENCES "audit_events"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "notification_deliveries_transport_nonblank" CHECK(length(trim("notification_deliveries"."transport_id")) > 0),
	CONSTRAINT "notification_deliveries_configuration_object" CHECK(json_valid("notification_deliveries"."configuration_json") and json_type("notification_deliveries"."configuration_json") = 'object'),
	CONSTRAINT "notification_deliveries_kind_valid" CHECK("notification_deliveries"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned')),
	CONSTRAINT "notification_deliveries_severity_valid" CHECK("notification_deliveries"."severity" in ('success', 'warning', 'error')),
	CONSTRAINT "notification_deliveries_subject_type_nonblank" CHECK(length(trim("notification_deliveries"."subject_type")) > 0),
	CONSTRAINT "notification_deliveries_subject_id_nonblank" CHECK(length(trim("notification_deliveries"."subject_id")) > 0),
	CONSTRAINT "notification_deliveries_title_nonblank" CHECK(length(trim("notification_deliveries"."title")) > 0),
	CONSTRAINT "notification_deliveries_body_nonblank" CHECK(length(trim("notification_deliveries"."body")) > 0),
	CONSTRAINT "notification_deliveries_state_valid" CHECK("notification_deliveries"."state" in ('pending', 'running', 'delivered', 'failed', 'ambiguous')),
	CONSTRAINT "notification_deliveries_attempt_count_valid" CHECK("notification_deliveries"."attempt_count" >= 0),
	CONSTRAINT "notification_deliveries_next_attempt_valid" CHECK("notification_deliveries"."next_attempt_at" >= "notification_deliveries"."created_at"),
	CONSTRAINT "notification_deliveries_lease_valid" CHECK((
            ("notification_deliveries"."lease_token" is null and "notification_deliveries"."lease_expires_at" is null)
            or ("notification_deliveries"."lease_token" is not null and "notification_deliveries"."lease_expires_at" is not null and "notification_deliveries"."lease_expires_at" >= "notification_deliveries"."created_at")
        )),
	CONSTRAINT "notification_deliveries_terminal_time_valid" CHECK((
            ("notification_deliveries"."delivered_at" is null or "notification_deliveries"."delivered_at" >= "notification_deliveries"."created_at")
            and ("notification_deliveries"."failed_at" is null or "notification_deliveries"."failed_at" >= "notification_deliveries"."created_at")
            and ("notification_deliveries"."ambiguous_at" is null or "notification_deliveries"."ambiguous_at" >= "notification_deliveries"."created_at")
        ))
);

INSERT INTO "notification_deliveries" ("id", "project_id", "destination_id", "secret_id", "source_event_id", "transport_id", "configuration_json", "kind", "severity", "subject_type", "subject_id", "title", "body", "state", "attempt_count", "next_attempt_at", "lease_token", "lease_expires_at", "effect_started_at", "delivered_at", "failed_at", "ambiguous_at", "external_id", "last_error", "created_at", "updated_at")
    SELECT "id", "project_id", "destination_id", "secret_id", "source_event_id", "transport_id", "configuration_json", "kind", "severity", "subject_type", "subject_id", "title", "body", "state", "attempt_count", "next_attempt_at", "lease_token", "lease_expires_at", "effect_started_at", "delivered_at", "failed_at", "ambiguous_at", "external_id", "last_error", "created_at", "updated_at" FROM "notification_deliveries_old";

DROP TABLE "notification_deliveries_old";

CREATE INDEX "notification_deliveries_project_destination_idx" ON "notification_deliveries" ("project_id","destination_id","created_at");

CREATE UNIQUE INDEX "notification_deliveries_project_destination_source_uidx" ON "notification_deliveries" ("project_id","destination_id","source_event_id");

CREATE INDEX "notification_deliveries_project_due_idx" ON "notification_deliveries" ("project_id","state","next_attempt_at");

CREATE TRIGGER notification_deliveries_lifecycle_admission BEFORE UPDATE OF state ON notification_deliveries
WHEN NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER notification_deliveries_retirement_insert BEFORE INSERT ON notification_deliveries
WHEN EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active')
BEGIN SELECT RAISE(IGNORE); END;

-- postdot:postgres

ALTER TABLE "user_notification_preferences" DROP CONSTRAINT "user_notification_preferences_event_kind_valid";

ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'weekly_digest'));

ALTER TABLE "user_notification_deliveries" DROP CONSTRAINT "user_notification_deliveries_event_kind_valid";

ALTER TABLE "user_notification_deliveries" ADD CONSTRAINT "user_notification_deliveries_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned', 'weekly_digest'));

ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'));

ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_kind_valid";

ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'));

ALTER TABLE "notification_subscriptions" DROP CONSTRAINT "notification_subscriptions_kind_valid";

ALTER TABLE "notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'));

ALTER TABLE "notification_user_preferences" DROP CONSTRAINT "notification_user_preferences_kind_valid";

ALTER TABLE "notification_user_preferences" ADD CONSTRAINT "notification_user_preferences_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'));

ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_kind_valid";

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_kind_valid" CHECK("kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due', 'client_review_decided', 'post_comment_mention', 'connection_needs_attention', 'post_assigned'));
