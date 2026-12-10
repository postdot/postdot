-- postdot:common

-- Runtime setting for the browser-side update check. The environment value only seeds it until
-- an administrator saves.
CREATE TABLE "installation_update_settings" (
    "id" text PRIMARY KEY NOT NULL,
    "check_for_updates" bigint DEFAULT 1 NOT NULL,
    "updated_at" bigint NOT NULL,
    CONSTRAINT "installation_update_settings_singleton" CHECK("id" = 'default'),
    CONSTRAINT "installation_update_settings_check_for_updates_valid" CHECK("check_for_updates" in (0, 1))
);

-- One row per person and release they dismissed, so a newer release is shown again.
CREATE TABLE "update_notice_dismissals" (
    "user_id" text NOT NULL,
    "version" text NOT NULL,
    "dismissed_at" bigint NOT NULL,
    PRIMARY KEY ("user_id", "version"),
    CONSTRAINT "update_notice_dismissals_version_nonblank" CHECK(length(trim("version")) > 0),
    FOREIGN KEY ("user_id") REFERENCES "user" ("id") ON DELETE cascade
);
