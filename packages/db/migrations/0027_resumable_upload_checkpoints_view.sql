-- postdot:common
-- Provider-neutral contract: a row means a job holds a resumable upload session or
-- receipt. A provider with its own checkpoint table joins it with UNION ALL. A later
-- migration that rebuilds a source table must drop and recreate this view around it.
CREATE VIEW "resumable_upload_checkpoints" AS
SELECT
    "project_id",
    "job_id"
FROM "youtube_upload_checkpoints";
