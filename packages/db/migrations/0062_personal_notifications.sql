-- Personal notification channels (e-mail, ntfy, Telegram).
--
-- A person chooses, per event and per channel, whether Postdot alerts them
-- outside the installation. `user_notification_preferences` is that grid,
-- `user_notification_channel_configs` holds the non-secret setup per channel
-- (ntfy server and topic, Telegram chat id) and
-- `user_notification_channel_secrets` the encrypted credentials (ntfy access
-- token, Telegram bot token), stored like the other Postdot secrets.
-- `user_notification_deliveries` is the durable outbox the worker drains with
-- retries; one row per person, channel and source event, so an event sends
-- once per channel. Expand-only: older releases ignore the new tables.
--
-- Two existing events become notification kinds: a publication waiting for
-- approval and a manual publication that is due. SQLite cannot alter a CHECK
-- constraint, so the five kind-constrained tables are rebuilt with their data,
-- indexes and triggers (the 0011 pattern); PostgreSQL alters the constraints.

-- postdot:common
CREATE TABLE "user_notification_preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"event_kind" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due')),
	CONSTRAINT "user_notification_preferences_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram')),
	CONSTRAINT "user_notification_preferences_enabled_valid" CHECK("enabled" in (0, 1))
);

CREATE UNIQUE INDEX "user_notification_preferences_user_event_channel_uidx" ON "user_notification_preferences" ("user_id","event_kind","channel");

CREATE TABLE "user_notification_channel_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"configuration_json" text NOT NULL,
	"secret_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_channel_configs_channel_valid" CHECK("channel" in ('ntfy', 'telegram')),
	CONSTRAINT "user_notification_channel_configs_configuration_nonblank" CHECK(length(trim("configuration_json")) > 0)
);

CREATE UNIQUE INDEX "user_notification_channel_configs_user_channel_uidx" ON "user_notification_channel_configs" ("user_id","channel");

CREATE TABLE "user_notification_channel_secrets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"version" bigint NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"ciphertext" blob NOT NULL,
	"nonce" blob NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_channel_secrets_channel_valid" CHECK("channel" in ('ntfy', 'telegram')),
	CONSTRAINT "user_notification_channel_secrets_version_valid" CHECK("version" > 0),
	CONSTRAINT "user_notification_channel_secrets_state_valid" CHECK("state" in ('active', 'retired')),
	CONSTRAINT "user_notification_channel_secrets_encryption_version_valid" CHECK("encryption_version" > 0),
	CONSTRAINT "user_notification_channel_secrets_encryption_key_nonblank" CHECK(length(trim("encryption_key_id")) > 0),
	CONSTRAINT "user_notification_channel_secrets_ciphertext_valid" CHECK(length("ciphertext") > 16),
	CONSTRAINT "user_notification_channel_secrets_nonce_valid" CHECK(length("nonce") = 12)
);

CREATE UNIQUE INDEX "user_notification_channel_secrets_user_channel_active_uidx" ON "user_notification_channel_secrets" ("user_id","channel") WHERE "state" = 'active';

CREATE UNIQUE INDEX "user_notification_channel_secrets_user_channel_version_uidx" ON "user_notification_channel_secrets" ("user_id","channel","version");

CREATE UNIQUE INDEX "user_notification_channel_secrets_user_channel_id_uidx" ON "user_notification_channel_secrets" ("user_id","channel","id");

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
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","source_event_id") REFERENCES "audit_events"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_deliveries_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram')),
	CONSTRAINT "user_notification_deliveries_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due')),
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

CREATE UNIQUE INDEX "user_notification_deliveries_user_channel_source_uidx" ON "user_notification_deliveries" ("user_id","channel","source_event_id");

CREATE INDEX "user_notification_deliveries_due_idx" ON "user_notification_deliveries" ("state","next_attempt_at","created_at");

CREATE INDEX "user_notification_deliveries_user_idx" ON "user_notification_deliveries" ("user_id","created_at");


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
	CONSTRAINT "notification_deliveries_kind_valid" CHECK("notification_deliveries"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due')),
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
	CONSTRAINT "notification_preferences_kind_valid" CHECK("notification_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'))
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
	CONSTRAINT "notification_subscriptions_kind_valid" CHECK("notification_subscriptions"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'))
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
	CONSTRAINT "notification_user_preferences_kind_valid" CHECK("notification_user_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'))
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
	CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due')),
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

CREATE TRIGGER user_notification_deliveries_lifecycle_admission BEFORE UPDATE OF state ON user_notification_deliveries
WHEN NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER user_notification_deliveries_retirement_insert BEFORE INSERT ON user_notification_deliveries
WHEN EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active')
BEGIN SELECT RAISE(IGNORE); END;

-- postdot:postgres
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_kind_valid";

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_kind_valid" CHECK("notification_deliveries"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'));

ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_kind_valid";

ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_kind_valid" CHECK("notification_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'));

ALTER TABLE "notification_subscriptions" DROP CONSTRAINT "notification_subscriptions_kind_valid";

ALTER TABLE "notification_subscriptions" ADD CONSTRAINT "notification_subscriptions_kind_valid" CHECK("notification_subscriptions"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'));

ALTER TABLE "notification_user_preferences" DROP CONSTRAINT "notification_user_preferences_kind_valid";

ALTER TABLE "notification_user_preferences" ADD CONSTRAINT "notification_user_preferences_kind_valid" CHECK("notification_user_preferences"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'));

ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK("notifications"."kind" in ('publication_published', 'publication_failed', 'publication_ambiguous', 'webhook_paused', 'approval_waiting', 'manual_due'));

create function user_notification_deliveries_lifecycle_admission_fn() returns trigger language plpgsql as $$
begin
    if NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) then
        -- null from a BEFORE trigger drops the row, which is RAISE(IGNORE) on SQLite
        return null;
    end if;
    return new;
end
$$;
create trigger user_notification_deliveries_lifecycle_admission before update of state on "user_notification_deliveries"
    for each row execute function user_notification_deliveries_lifecycle_admission_fn();

create function user_notification_deliveries_retirement_insert_fn() returns trigger language plpgsql as $$
begin
    if EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active') then
        return null;
    end if;
    return new;
end
$$;
create trigger user_notification_deliveries_retirement_insert before insert on "user_notification_deliveries"
    for each row execute function user_notification_deliveries_retirement_insert_fn();
