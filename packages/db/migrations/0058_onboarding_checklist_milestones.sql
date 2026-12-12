-- First-run checklist milestones: a step once reached stays reached for the
-- user in that project, even when the work moves on (a draft that gets
-- scheduled is no longer a draft). Expand-only: older releases ignore the
-- new table.
-- postdot:common
CREATE TABLE "onboarding_checklist_milestones" (
	"user_id" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
	"project_id" text NOT NULL REFERENCES "projects"(id) ON DELETE CASCADE,
	"step" text NOT NULL CHECK ("step" in ('channel', 'draft', 'scheduled')),
	"recorded_at" bigint NOT NULL,
	PRIMARY KEY ("user_id", "project_id", "step")
);
