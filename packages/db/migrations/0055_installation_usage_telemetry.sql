-- Weekly usage pulse switch and send state (SPEC-023). One row per installation.
-- Expand-only: older releases ignore the new table.
-- postdot:common
CREATE TABLE "installation_usage_telemetry" (
    "id" text PRIMARY KEY NOT NULL CHECK ("id" = 'default'),
    "enabled" bigint NOT NULL CHECK ("enabled" in (0, 1)),
    "notice_dismissed_at" bigint,
    "last_sent_at" bigint,
    "updated_at" bigint NOT NULL
);
