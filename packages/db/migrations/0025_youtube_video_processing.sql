-- postdot:common
ALTER TABLE "youtube_upload_checkpoints" ADD COLUMN "processing_state" text;
ALTER TABLE "youtube_upload_checkpoints" ADD COLUMN "processing_reason" text;
ALTER TABLE "youtube_upload_checkpoints" ADD COLUMN "actual_privacy" text;
ALTER TABLE "youtube_upload_checkpoints" ADD COLUMN "processing_checked_at" bigint;
ALTER TABLE "youtube_upload_checkpoints" ADD COLUMN "processing_next_check_at" bigint;
