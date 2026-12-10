-- Weekly usage pulse switch and send state (SPEC-024). One row per installation.
-- Expand-only: older releases ignore the new table.
-- postdot:common
CREATE TABLE "installation_usage_telemetry" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "enabled" bigint NOT NULL CHECK ("enabled" in (0, 1)),
    "notice_dismissed_at" bigint,
    "notice_dismissed_with_endpoint" bigint NOT NULL DEFAULT 0 CHECK ("notice_dismissed_with_endpoint" in (0, 1)),
    "notice_shown_at" bigint,
    "notice_shown_with_endpoint" bigint NOT NULL DEFAULT 0 CHECK ("notice_shown_with_endpoint" in (0, 1)),
    "last_sent_at" bigint,
    "pending_nonce" text,
    "pending_week" text,
    "failure_count" bigint NOT NULL DEFAULT 0,
    "next_attempt_at" bigint,
    "last_attempt_at" bigint,
    "last_attempt_status" text CHECK ("last_attempt_status" in ('sent', 'failed', 'invalid_pulse')),
    "updated_at" bigint NOT NULL
);
