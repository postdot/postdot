-- Covering index for the notification inbox reads' publish-undone check.
--
-- Measured at the scale seed (11,854 notifications, 33,626 audit events,
-- scripts/perf-scale-seed.ts): the inbox statements filter out published
-- notifications that a later publication.publish_undone audit event
-- superseded through a correlated EXISTS on audit_events. The planner
-- served that EXISTS from audit_events_project_entity_created_idx
-- (project_id, entity_type, created_at), which cannot use the entity_id
-- equality, so every scanned notification row re-scanned every publication
-- audit event since its created_at. One project-inbox page (and the event
-- stream's access check, which runs the same statement with limit 1) took
-- 55.8 s of single-query time and froze the whole server on each Studio
-- page load. Forcing the entity index made the same query 25 ms; this
-- index covers all five terms (project_id, entity_type, entity_id, action
-- equalities plus the created_at range), both planners pick it without
-- hints, and the measured query time is 17.5 ms.
--
-- The index extends the left prefix of audit_events_project_id_entity_idx
-- (project_id, entity_type, entity_id); that index is kept because narrow
-- lookups still prefer the smaller one, at the cost of one more index
-- maintained per appended audit event.
--
-- On PostgreSQL the build runs outside the migration transaction with
-- CONCURRENTLY so writes are not blocked during a rolling release; the
-- SQLite build runs in the transaction. Expand-only: older releases ignore
-- the index.

-- postdot:sqlite
CREATE INDEX "audit_events_project_entity_action_created_idx" ON "audit_events" ("project_id", "entity_type", "entity_id", "action", "created_at");

-- postdot:postgres-maintenance
CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_events_project_entity_action_created_idx" ON "audit_events" ("project_id", "entity_type", "entity_id", "action", "created_at");
