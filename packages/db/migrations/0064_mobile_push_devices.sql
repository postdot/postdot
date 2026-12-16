-- Mobile push devices and the installation push identity (ADR-115).
--
-- `user_push_devices` holds one row per app install the signed-in user
-- registered: platform, FCM/APNs device token and the device P-256 public
-- key notifications are encrypted to. `installation_push_identity` is the
-- singleton Ed25519 key pair this installation signs relay requests with;
-- the private key is encrypted like the other installation secrets.
--
-- The `mobile` channel joins email, ntfy and Telegram in the personal
-- notification CHECK constraints. SQLite rebuilds the three constrained
-- tables; PostgreSQL alters the constraints. Registering a device also
-- creates the user's `mobile` channel config row, and removing the last
-- device removes it again, so those tables already carry the channel.

-- postdot:common
CREATE TABLE "user_push_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"platform" text NOT NULL,
	"device_token" text NOT NULL,
	"public_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"last_seen_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_push_devices_platform_valid" CHECK("platform" in ('android', 'ios')),
	CONSTRAINT "user_push_devices_token_nonblank" CHECK(length(trim("device_token")) > 0),
	CONSTRAINT "user_push_devices_public_key_nonblank" CHECK(length(trim("public_key")) > 0)
);

CREATE UNIQUE INDEX "user_push_devices_token_uidx" ON "user_push_devices" ("device_token");

CREATE INDEX "user_push_devices_user_idx" ON "user_push_devices" ("user_id","created_at");

CREATE TABLE "installation_push_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"installation_id" text NOT NULL,
	"public_key" text NOT NULL,
	"encryption_version" bigint NOT NULL,
	"encryption_key_id" text NOT NULL,
	"private_key_ciphertext" blob NOT NULL,
	"private_key_nonce" blob NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "installation_push_identity_installation_nonblank" CHECK(length(trim("installation_id")) > 0),
	CONSTRAINT "installation_push_identity_public_key_nonblank" CHECK(length(trim("public_key")) > 0),
	CONSTRAINT "installation_push_identity_encryption_version_valid" CHECK("encryption_version" > 0),
	CONSTRAINT "installation_push_identity_encryption_key_nonblank" CHECK(length(trim("encryption_key_id")) > 0),
	CONSTRAINT "installation_push_identity_ciphertext_valid" CHECK(length("private_key_ciphertext") > 16),
	CONSTRAINT "installation_push_identity_nonce_valid" CHECK(length("private_key_nonce") = 12)
);

CREATE UNIQUE INDEX "installation_push_identity_installation_uidx" ON "installation_push_identity" ("installation_id");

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
	CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due')),
	CONSTRAINT "user_notification_preferences_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_notification_preferences_enabled_valid" CHECK("enabled" in (0, 1))
);

INSERT INTO "user_notification_preferences" SELECT * FROM "user_notification_preferences_old";

DROP TABLE "user_notification_preferences_old";

CREATE UNIQUE INDEX "user_notification_preferences_user_event_channel_uidx" ON "user_notification_preferences" ("user_id","event_kind","channel");

ALTER TABLE "user_notification_channel_configs" RENAME TO "user_notification_channel_configs_old";

CREATE TABLE "user_notification_channel_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"configuration_json" text NOT NULL,
	"secret_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_notification_channel_configs_channel_valid" CHECK("channel" in ('ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_notification_channel_configs_configuration_nonblank" CHECK(length(trim("configuration_json")) > 0)
);

INSERT INTO "user_notification_channel_configs" SELECT * FROM "user_notification_channel_configs_old";

DROP TABLE "user_notification_channel_configs_old";

CREATE UNIQUE INDEX "user_notification_channel_configs_user_channel_uidx" ON "user_notification_channel_configs" ("user_id","channel");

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

INSERT INTO "user_notification_deliveries" SELECT * FROM "user_notification_deliveries_old";

DROP TABLE "user_notification_deliveries_old";

CREATE UNIQUE INDEX "user_notification_deliveries_user_channel_source_uidx" ON "user_notification_deliveries" ("user_id","channel","source_event_id");

CREATE INDEX "user_notification_deliveries_due_idx" ON "user_notification_deliveries" ("state","next_attempt_at","created_at");

CREATE INDEX "user_notification_deliveries_user_idx" ON "user_notification_deliveries" ("user_id","created_at");

CREATE TRIGGER user_notification_deliveries_lifecycle_admission BEFORE UPDATE OF state ON user_notification_deliveries
WHEN NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER user_notification_deliveries_retirement_insert BEFORE INSERT ON user_notification_deliveries
WHEN EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active')
BEGIN SELECT RAISE(IGNORE); END;

-- postdot:postgres
ALTER TABLE "user_notification_preferences" DROP CONSTRAINT "user_notification_preferences_channel_valid";

ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile'));

ALTER TABLE "user_notification_channel_configs" DROP CONSTRAINT "user_notification_channel_configs_channel_valid";

ALTER TABLE "user_notification_channel_configs" ADD CONSTRAINT "user_notification_channel_configs_channel_valid" CHECK("channel" in ('ntfy', 'telegram', 'mobile'));

ALTER TABLE "user_notification_deliveries" DROP CONSTRAINT "user_notification_deliveries_channel_valid";

ALTER TABLE "user_notification_deliveries" ADD CONSTRAINT "user_notification_deliveries_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile'));
