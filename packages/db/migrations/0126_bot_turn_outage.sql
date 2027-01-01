-- What a bot remembers across a failed turn and a missing model (G-REPORT findings 1 and 5).
--
-- `turn_retry_at` and `turn_failures` space out retries after failed turns, so an outage of
-- the model costs a few calls instead of one per pass; `turn_outage_at` says when the current
-- run of failures began and `turn_outage_notice_at` when the one quiet notice about it was
-- written. `model_notice` holds the last "your model is gone" fingerprint told to the person,
-- so the notice is written once per change, not once per pass.
--
-- Expand-only: older releases ignore these columns.

-- postdot:common
ALTER TABLE "dots" ADD COLUMN "turn_retry_at" bigint NOT NULL DEFAULT 0;
ALTER TABLE "dots" ADD COLUMN "turn_failures" integer NOT NULL DEFAULT 0;
ALTER TABLE "dots" ADD COLUMN "turn_outage_at" bigint;
ALTER TABLE "dots" ADD COLUMN "turn_outage_notice_at" bigint;
ALTER TABLE "dots" ADD COLUMN "model_notice" text;
