-- postdot:common
-- One-time upgrade steps that need runtime configuration, such as environment values,
-- that a migration cannot read. A row records a completed step: the server inserts it in
-- the same transaction as the step, so a step runs once and a failed step runs again on
-- the next start. Migrations seed no rows, so a freshly migrated database stays empty for
-- backup restore and engine transfer, and a transfer carries the completed steps over.
CREATE TABLE "installation_upgrade_steps" (
    "id" text PRIMARY KEY NOT NULL,
    "completed_at" bigint NOT NULL
);
