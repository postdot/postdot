-- Webhook pause alerts get their own notification kind, and manual webhook delivery attempts are flagged so they stay out of the automatic retry cycle.
-- SQLite cannot alter a CHECK constraint, so the five kind-constrained tables are rebuilt with their data, indexes and triggers.

-- postdot:common
ALTER TABLE "webhook_deliveries" ADD "manual" bigint DEFAULT 0 NOT NULL;

-- postdot:sqlite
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
	CONSTRAINT "notification_deliveries_kind_valid" CHECK("notification_deliveries"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused')),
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

INSERT INTO "notification_deliveries" SELECT * FROM "notification_deliveries_old";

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
	CONSTRAINT "notification_preferences_kind_valid" CHECK("notification_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'))
);

INSERT INTO "notification_preferences" SELECT * FROM "notification_preferences_old";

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
	CONSTRAINT "notification_subscriptions_kind_valid" CHECK("notification_subscriptions"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'))
);

INSERT INTO "notification_subscriptions" SELECT * FROM "notification_subscriptions_old";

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
	CONSTRAINT "notification_user_preferences_kind_valid" CHECK("notification_user_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'))
);

INSERT INTO "notification_user_preferences" SELECT * FROM "notification_user_preferences_old";

DROP TABLE "notification_user_preferences_old";

CREATE UNIQUE INDEX "notification_user_preferences_user_kind_uidx" ON "notification_user_preferences" ("user_id","kind");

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
	CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused')),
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

INSERT INTO "notifications" SELECT * FROM "notifications_old";

DROP TABLE "notifications_old";

CREATE INDEX "notifications_user_inbox_idx" ON "notifications" ("recipient_user_id","project_id","archived_at","created_at");

CREATE UNIQUE INDEX "notifications_user_project_source_event_uidx" ON "notifications" ("recipient_user_id","project_id","source_event_id");

CREATE INDEX "notifications_user_unread_idx" ON "notifications" ("recipient_user_id","project_id","read_at","archived_at");

-- Earlier webhook pause alerts reused the publication failure kind.
UPDATE "notifications" SET "kind" = 'webhook_paused'
WHERE "kind" = 'publication_failed' AND "subject_type" = 'webhook_subscription';

-- Existing e-mail destinations that follow publication failures also follow webhook pauses.
INSERT INTO "notification_subscriptions" ("id", "project_id", "destination_id", "kind", "enabled")
SELECT lower(hex(randomblob(16))), "project_id", "destination_id", 'webhook_paused', "enabled"
FROM "notification_subscriptions"
WHERE "kind" = 'publication_failed'
	AND EXISTS (
		SELECT 1 FROM "notification_destinations" d
		WHERE d."project_id" = "notification_subscriptions"."project_id"
			AND d."id" = "notification_subscriptions"."destination_id"
			AND d."transport_id" = 'email'
	);

-- postdot:postgres
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_kind_valid";

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_kind_valid" CHECK("notification_deliveries"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'));

ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_kind_valid";

ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_kind_valid" CHECK("notification_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'));

ALTER TABLE "notification_subscriptions" DROP CONSTRAINT "notification_subscriptions_kind_valid";

ALTER TABLE "notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_kind_valid" CHECK("notification_subscriptions"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'));

ALTER TABLE "notification_user_preferences" DROP CONSTRAINT "notification_user_preferences_kind_valid";

ALTER TABLE "notification_user_preferences" ADD CONSTRAINT "notification_user_preferences_kind_valid" CHECK("notification_user_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'));

ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused'));

-- Earlier webhook pause alerts reused the publication failure kind.
UPDATE "notifications" SET "kind" = 'webhook_paused'
WHERE "kind" = 'publication_failed' AND "subject_type" = 'webhook_subscription';

-- Existing e-mail destinations that follow publication failures also follow webhook pauses.
INSERT INTO "notification_subscriptions" ("id", "project_id", "destination_id", "kind", "enabled")
SELECT gen_random_uuid()::text, "project_id", "destination_id", 'webhook_paused', "enabled"
FROM "notification_subscriptions"
WHERE "kind" = 'publication_failed'
	AND EXISTS (
		SELECT 1 FROM "notification_destinations" d
		WHERE d."project_id" = "notification_subscriptions"."project_id"
			AND d."id" = "notification_subscriptions"."destination_id"
			AND d."transport_id" = 'email'
	);
