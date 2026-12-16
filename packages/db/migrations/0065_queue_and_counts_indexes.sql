-- Indexes for the Studio queue, counts, tags and analytics reads.
--
-- Measured at 15,000 publications (server-performance-2026-12-16): the
-- per-page summary counts scanned the heap for columns a covering index can
-- supply, the created-date queue sorts sorted the whole project, the tag
-- filter and tag list walked publication_tags through its primary key instead
-- of by tag, and the analytics history read sorted by (created_at, sequence)
-- after filtering on entity_type. A queue-order index on (project, scheduled
-- bucket, scheduled_at, updated_at) was tried and dropped: both planners then
-- scanned in schedule order and applied the calendar range filter late,
-- which was slower than filtering first and sorting the survivors.
--
-- The counts index covers the counts statement's columns (state,
-- delivery_mode, post_id, scheduled_at) after the project prefix, and its
-- (state, delivery_mode, review_state) prefix is the due-manual-publication
-- eligibility filter. It does not serve calendar ranges, whose scheduled_at
-- filter sits behind the state/delivery_mode columns. The earlier publication_tags(project_id,
-- tag_id) index is redundant now: the new three-column index shares its
-- left prefix, so this migration drops it.
--
-- On PostgreSQL the builds run outside the migration transaction with
-- CONCURRENTLY so writes are not blocked during a rolling release; the
-- SQLite builds run in the transaction. Expand-only otherwise: older
-- releases ignore the indexes.

-- postdot:sqlite
CREATE INDEX "publications_project_created_idx" ON "publications" ("project_id", "created_at" DESC, "id");

CREATE INDEX "publications_project_counts_idx" ON "publications" ("project_id", "state", "delivery_mode", "review_state", "post_id", "scheduled_at", "id");

CREATE INDEX "publication_tags_project_tag_pub_idx" ON "publication_tags" ("project_id", "tag_id", "publication_id");

CREATE INDEX "audit_events_project_entity_created_idx" ON "audit_events" ("project_id", "entity_type", "created_at", "sequence");

DROP INDEX IF EXISTS "publication_tags_project_tag_idx";

-- postdot:postgres-maintenance
CREATE INDEX CONCURRENTLY IF NOT EXISTS "publications_project_created_idx" ON "publications" ("project_id", "created_at" DESC, "id");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "publications_project_counts_idx" ON "publications" ("project_id", "state", "delivery_mode", "review_state", "post_id", "scheduled_at", "id");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "publication_tags_project_tag_pub_idx" ON "publication_tags" ("project_id", "tag_id", "publication_id");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_events_project_entity_created_idx" ON "audit_events" ("project_id", "entity_type", "created_at", "sequence");

DROP INDEX CONCURRENTLY IF EXISTS "publication_tags_project_tag_idx";
