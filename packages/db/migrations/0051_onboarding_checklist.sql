-- First-run checklist dismissal and project overview indexes.
-- The dismissal row is one per user and hides the Studio first-run checklist
-- on every device once the user dismisses it or completes it. The indexes
-- serve the bounded per-project aggregates behind the all-projects home.
-- Expand-only: older releases ignore the new table and indexes.

-- postdot:common
CREATE TABLE "onboarding_checklist_dismissals" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	"dismissed_at" bigint NOT NULL
);

CREATE INDEX "publications_project_state_scheduled_idx" ON "publications" ("project_id", "state", "scheduled_at");
CREATE INDEX "publications_project_state_published_idx" ON "publications" ("project_id", "state", "published_at");
