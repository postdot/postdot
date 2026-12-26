-- Default queue order and half-open calendar windows share this index.
-- The queue explicitly orders null schedules last on both engines.
-- postdot:sqlite
CREATE INDEX "publications_project_queue_idx" ON "publications" ("project_id", "scheduled_at", "updated_at" DESC, "id");

-- postdot:postgres-maintenance
CREATE INDEX CONCURRENTLY IF NOT EXISTS "publications_project_queue_idx" ON "publications" ("project_id", "scheduled_at", "updated_at" DESC, "id");
