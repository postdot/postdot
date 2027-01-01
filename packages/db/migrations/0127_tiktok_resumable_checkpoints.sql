-- The resumable-upload guards (expired-claim recovery, the late stop,
-- cancellation and trashing) ask this view which jobs hold a resumable
-- upload. Migration 0027 created it from YouTube alone and anticipated
-- joining every provider with its own checkpoint table; TikTok gained its
-- table in 0059 without joining, so its in-progress uploads were treated as
-- nothing sent: an expired claim came back ambiguous instead of resuming,
-- and a late stop told a TikTok post that may still publish as never sent,
-- advancing a recurring series beside it. Join both tables now.
--
-- Expand-only: the column list is unchanged, so older releases keep
-- reading the view.

-- postdot:postgres
CREATE OR REPLACE VIEW "resumable_upload_checkpoints" AS
SELECT
    "project_id",
    "job_id"
FROM "youtube_upload_checkpoints"
UNION ALL
SELECT
    "project_id",
    "job_id"
FROM "tiktok_publish_checkpoints";

-- postdot:sqlite
DROP VIEW "resumable_upload_checkpoints";
CREATE VIEW "resumable_upload_checkpoints" AS
SELECT
    "project_id",
    "job_id"
FROM "youtube_upload_checkpoints"
UNION ALL
SELECT
    "project_id",
    "job_id"
FROM "tiktok_publish_checkpoints";
