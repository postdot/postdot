-- Per-project video retention (ADR-108): off by default (null), adjustable per project
-- and overridable per video ('temporary' or 'keep'). Expand-only.

-- postdot:common
ALTER TABLE "projects" ADD "video_retention_days" bigint;
ALTER TABLE "temporary_video_retention" ADD "policy" text;
