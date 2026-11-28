-- postdot:common
CREATE TABLE "webhook_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"events_json" text NOT NULL,
	"secret_version" bigint DEFAULT 1 NOT NULL,
	"secret_encryption_version" bigint NOT NULL,
	"secret_encryption_key_id" text NOT NULL,
	"secret_ciphertext" blob NOT NULL,
	"secret_nonce" blob NOT NULL,
	"previous_secret_version" bigint,
	"previous_secret_encryption_version" bigint,
	"previous_secret_encryption_key_id" text,
	"previous_secret_ciphertext" blob,
	"previous_secret_nonce" blob,
	"previous_secret_expires_at" bigint,
	"state" text DEFAULT 'active' NOT NULL,
	"paused_reason" text,
	"cursor_sequence" bigint DEFAULT 0 NOT NULL,
	"created_by_actor_id" text NOT NULL,
	"updated_by_actor_id" text NOT NULL,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	"updated_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","created_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","updated_by_actor_id") REFERENCES "actors"("project_id","id") ON UPDATE no action ON DELETE restrict DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "webhook_subscriptions_url_nonblank" CHECK(length(trim("webhook_subscriptions"."url")) > 0),
	CONSTRAINT "webhook_subscriptions_events_array" CHECK(json_valid("webhook_subscriptions"."events_json") and json_type("webhook_subscriptions"."events_json") = 'array'),
	CONSTRAINT "webhook_subscriptions_secret_version_valid" CHECK("webhook_subscriptions"."secret_version" > 0),
	CONSTRAINT "webhook_subscriptions_secret_enc_ver_valid" CHECK("webhook_subscriptions"."secret_encryption_version" > 0),
	CONSTRAINT "webhook_subscriptions_secret_key_nonblank" CHECK(length(trim("webhook_subscriptions"."secret_encryption_key_id")) > 0),
	CONSTRAINT "webhook_subscriptions_secret_ciphertext_valid" CHECK(length("webhook_subscriptions"."secret_ciphertext") > 16),
	CONSTRAINT "webhook_subscriptions_secret_nonce_valid" CHECK(length("webhook_subscriptions"."secret_nonce") = 12),
	CONSTRAINT "webhook_subscriptions_prev_secret_valid" CHECK((
            "webhook_subscriptions"."previous_secret_version" is null
            and "webhook_subscriptions"."previous_secret_encryption_version" is null
            and "webhook_subscriptions"."previous_secret_encryption_key_id" is null
            and "webhook_subscriptions"."previous_secret_ciphertext" is null
            and "webhook_subscriptions"."previous_secret_nonce" is null
            and "webhook_subscriptions"."previous_secret_expires_at" is null
        ) or (
            "webhook_subscriptions"."previous_secret_version" is not null
            and "webhook_subscriptions"."previous_secret_version" > 0
            and "webhook_subscriptions"."previous_secret_version" < "webhook_subscriptions"."secret_version"
            and "webhook_subscriptions"."previous_secret_encryption_version" is not null
            and "webhook_subscriptions"."previous_secret_encryption_version" > 0
            and "webhook_subscriptions"."previous_secret_encryption_key_id" is not null
            and length(trim("webhook_subscriptions"."previous_secret_encryption_key_id")) > 0
            and "webhook_subscriptions"."previous_secret_ciphertext" is not null
            and length("webhook_subscriptions"."previous_secret_ciphertext") > 16
            and "webhook_subscriptions"."previous_secret_nonce" is not null
            and length("webhook_subscriptions"."previous_secret_nonce") = 12
            and "webhook_subscriptions"."previous_secret_expires_at" is not null
            and "webhook_subscriptions"."previous_secret_expires_at" >= "webhook_subscriptions"."created_at"
        )),
	CONSTRAINT "webhook_subscriptions_state_valid" CHECK("webhook_subscriptions"."state" in ('active', 'paused')),
	CONSTRAINT "webhook_subscriptions_paused_reason_valid" CHECK((
            "webhook_subscriptions"."state" = 'active'
            and "webhook_subscriptions"."paused_reason" is null
        ) or (
            "webhook_subscriptions"."state" = 'paused'
            and (
                "webhook_subscriptions"."paused_reason" is null
                or length(trim("webhook_subscriptions"."paused_reason")) > 0
            )
        )),
	CONSTRAINT "webhook_subscriptions_cursor_valid" CHECK("webhook_subscriptions"."cursor_sequence" >= 0),
	CONSTRAINT "webhook_subscriptions_timestamps_valid" CHECK("webhook_subscriptions"."updated_at" >= "webhook_subscriptions"."created_at")
);

CREATE UNIQUE INDEX "webhook_subscriptions_project_id_id_uidx" ON "webhook_subscriptions" ("project_id","id");

CREATE INDEX "webhook_subscriptions_project_state_idx" ON "webhook_subscriptions" ("project_id","state");

CREATE TABLE "webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"subscription_id" text NOT NULL,
	"event_id" text NOT NULL,
	"event_sequence" bigint,
	"event_type" text NOT NULL,
	"attempt_number" bigint DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"response_status" bigint,
	"duration_ms" bigint,
	"response_excerpt" text,
	"next_attempt_at" bigint,
	"created_at" bigint DEFAULT (cast(unixepoch('subsecond') * 1000 as bigint)) NOT NULL,
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("project_id","subscription_id") REFERENCES "webhook_subscriptions"("project_id","id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "webhook_deliveries_event_id_nonblank" CHECK(length(trim("webhook_deliveries"."event_id")) > 0),
	CONSTRAINT "webhook_deliveries_event_seq_valid" CHECK("webhook_deliveries"."event_sequence" is null or "webhook_deliveries"."event_sequence" > 0),
	CONSTRAINT "webhook_deliveries_event_type_nonblank" CHECK(length(trim("webhook_deliveries"."event_type")) > 0),
	CONSTRAINT "webhook_deliveries_attempt_valid" CHECK("webhook_deliveries"."attempt_number" > 0),
	CONSTRAINT "webhook_deliveries_status_valid" CHECK("webhook_deliveries"."status" in ('pending', 'retrying', 'delivered', 'failed')),
	CONSTRAINT "webhook_deliveries_response_status_valid" CHECK("webhook_deliveries"."response_status" is null or ("webhook_deliveries"."response_status" >= 100 and "webhook_deliveries"."response_status" <= 599)),
	CONSTRAINT "webhook_deliveries_duration_valid" CHECK("webhook_deliveries"."duration_ms" is null or "webhook_deliveries"."duration_ms" >= 0),
	CONSTRAINT "webhook_deliveries_excerpt_valid" CHECK("webhook_deliveries"."response_excerpt" is null or octet_length("webhook_deliveries"."response_excerpt") <= 1024),
	CONSTRAINT "webhook_deliveries_next_attempt_valid" CHECK("webhook_deliveries"."next_attempt_at" is null or "webhook_deliveries"."next_attempt_at" >= "webhook_deliveries"."created_at")
);

CREATE INDEX "webhook_deliveries_sub_created_idx" ON "webhook_deliveries" ("project_id","subscription_id","created_at","id");

CREATE INDEX "webhook_deliveries_sub_event_idx" ON "webhook_deliveries" ("project_id","subscription_id","event_id");
