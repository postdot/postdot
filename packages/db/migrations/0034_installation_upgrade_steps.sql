-- postdot:common
-- One-time upgrade steps that need runtime configuration, such as environment values,
-- that a migration cannot read. A migration records a step as pending; the first server
-- start that runs it records completed_at in the same transaction, so it never runs again.
CREATE TABLE "installation_upgrade_steps" (
    "id" text PRIMARY KEY NOT NULL,
    "completed_at" bigint
);

-- Stored LinkedIn applications gained the Community Management setting in 0033. The step
-- turns it on once for the application that LINKEDIN_COMMUNITY_MANAGEMENT used to enable.
INSERT INTO "installation_upgrade_steps" ("id")
VALUES ('linkedin_community_management_from_environment');
