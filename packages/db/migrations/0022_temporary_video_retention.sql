-- postdot:common
CREATE TABLE "temporary_video_retention" (
    "project_id" text NOT NULL,
    "asset_id" text NOT NULL,
    "trashed_at" bigint,
    PRIMARY KEY ("project_id", "asset_id"),
    FOREIGN KEY ("project_id", "asset_id") REFERENCES "media_assets" ("project_id", "id") ON DELETE cascade
);

-- Runtime media storage settings. Environment values only seed them until an administrator saves.
CREATE TABLE "installation_media_settings" (
    "id" text PRIMARY KEY NOT NULL,
    "max_source_bytes" bigint,
    "temporary_video_retention_days" bigint NOT NULL,
    "updated_at" bigint NOT NULL,
    CONSTRAINT "installation_media_settings_singleton" CHECK("id" = 'default'),
    CONSTRAINT "installation_media_settings_max_source_bytes_valid" CHECK("max_source_bytes" is null or "max_source_bytes" > 0),
    CONSTRAINT "installation_media_settings_retention_days_valid" CHECK("temporary_video_retention_days" between 1 and 3650)
);
