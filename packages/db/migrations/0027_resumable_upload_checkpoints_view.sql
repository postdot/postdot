-- postdot:common
CREATE VIEW "resumable_upload_checkpoints" AS
SELECT
    "project_id",
    "job_id",
    "execution_revision_id",
    "created_at",
    "processing_state",
    "processing_next_check_at"
FROM "youtube_upload_checkpoints";
