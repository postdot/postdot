-- postdot:common
CREATE TABLE "temporary_video_retention" (
    "project_id" text NOT NULL,
    "asset_id" text NOT NULL,
    "trashed_at" bigint,
    PRIMARY KEY ("project_id", "asset_id"),
    FOREIGN KEY ("project_id", "asset_id") REFERENCES "media_assets" ("project_id", "id") ON DELETE cascade
);
