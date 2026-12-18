-- Weekly digest (0.8 candidate 8): one opt-in summary of a project's publishing and performance,
-- delivered through the notification channels a member already set up.
--
-- `user_weekly_digest_schedules` is the member's own choice: a weekday and an hour in their own
-- time zone, resolved to an instant by the shared daylight-saving helper. No row means the
-- documented default, Monday 09:00 in the member's zone.
--
-- `user_weekly_digest_deliveries` is the durable outbox the existing notification worker drains
-- with claims, leases and retries. A digest is not projected from a project fact, so it carries no
-- source event; it keeps its own week key instead, and the unique index over
-- (user_id, channel, project_id, week_start) is what makes a restart, a retried plan or a second
-- instance unable to send the same week twice.
--
-- `user_notification_preferences` gains the `weekly_digest` event kind: the event sits in the
-- existing events x channels grid, off until the member turns it on.
--
-- Expand-only: older releases ignore both new tables and reject a `weekly_digest` preference
-- through their old CHECK constraint, which is the safe direction for a rolling upgrade.

-- postdot:common
CREATE TABLE "user_weekly_digest_schedules" (
	"user_id" text PRIMARY KEY NOT NULL,
	"weekday" bigint NOT NULL,
	"hour" bigint NOT NULL,
	"time_zone" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_weekly_digest_schedules_weekday_valid" CHECK("weekday" >= 0 AND "weekday" <= 6),
	CONSTRAINT "user_weekly_digest_schedules_hour_valid" CHECK("hour" >= 0 AND "hour" <= 23),
	CONSTRAINT "user_weekly_digest_schedules_time_zone_nonblank" CHECK(length(trim("time_zone")) > 0),
	CONSTRAINT "user_weekly_digest_schedules_time_zone_length" CHECK(length("time_zone") <= 100)
);

CREATE TABLE "user_weekly_digest_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"project_id" text NOT NULL,
	"week_start" text NOT NULL,
	"secret_id" text,
	"configuration_json" text NOT NULL,
	"payload_json" text NOT NULL,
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
	FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "user_weekly_digest_deliveries_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_weekly_digest_deliveries_week_start_valid" CHECK(length("week_start") = 10),
	CONSTRAINT "user_weekly_digest_deliveries_configuration_nonblank" CHECK(length(trim("configuration_json")) > 0),
	CONSTRAINT "user_weekly_digest_deliveries_payload_nonblank" CHECK(length(trim("payload_json")) > 0),
	CONSTRAINT "user_weekly_digest_deliveries_state_valid" CHECK("state" in ('pending', 'running', 'delivered', 'failed', 'ambiguous')),
	CONSTRAINT "user_weekly_digest_deliveries_attempt_count_valid" CHECK("attempt_count" >= 0),
	CONSTRAINT "user_weekly_digest_deliveries_next_attempt_valid" CHECK("next_attempt_at" >= "created_at"),
	CONSTRAINT "user_weekly_digest_deliveries_lease_valid" CHECK((
            ("lease_token" is null and "lease_expires_at" is null)
            or ("lease_token" is not null and "lease_expires_at" is not null and "lease_expires_at" >= "created_at")
        )),
	CONSTRAINT "user_weekly_digest_deliveries_terminal_time_valid" CHECK((
            ("delivered_at" is null or "delivered_at" >= "created_at")
            and ("failed_at" is null or "failed_at" >= "created_at")
            and ("ambiguous_at" is null or "ambiguous_at" >= "created_at")
        ))
);

CREATE UNIQUE INDEX "user_weekly_digest_deliveries_week_uidx" ON "user_weekly_digest_deliveries" ("user_id","channel","project_id","week_start");

CREATE INDEX "user_weekly_digest_deliveries_due_idx" ON "user_weekly_digest_deliveries" ("state","next_attempt_at","created_at");

CREATE INDEX "user_weekly_digest_deliveries_user_idx" ON "user_weekly_digest_deliveries" ("user_id","created_at");

-- postdot:sqlite
CREATE TRIGGER user_weekly_digest_deliveries_retirement_insert BEFORE INSERT ON user_weekly_digest_deliveries
WHEN EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active')
BEGIN SELECT RAISE(IGNORE); END;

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
	CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'weekly_digest')),
	CONSTRAINT "user_notification_preferences_channel_valid" CHECK("channel" in ('email', 'ntfy', 'telegram', 'mobile')),
	CONSTRAINT "user_notification_preferences_enabled_valid" CHECK("enabled" in (0, 1))
);

INSERT INTO "user_notification_preferences" SELECT * FROM "user_notification_preferences_old";

DROP TABLE "user_notification_preferences_old";

CREATE UNIQUE INDEX "user_notification_preferences_user_event_channel_uidx" ON "user_notification_preferences" ("user_id","event_kind","channel");

-- postdot:postgres
ALTER TABLE "user_notification_preferences" DROP CONSTRAINT "user_notification_preferences_event_kind_valid";

ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_event_kind_valid" CHECK("event_kind" in ('approval_waiting', 'publication_failed', 'manual_due', 'weekly_digest'));

create function user_weekly_digest_deliveries_retirement_insert_fn() returns trigger language plpgsql as $$
begin
    if EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active') then
        return null;
    end if;
    return new;
end
$$;
create trigger user_weekly_digest_deliveries_retirement_insert before insert on "user_weekly_digest_deliveries"
    for each row execute function user_weekly_digest_deliveries_retirement_insert_fn();
