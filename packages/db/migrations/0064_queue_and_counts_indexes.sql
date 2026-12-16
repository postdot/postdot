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
-- Expand-only: older releases ignore the indexes.

-- postdot:common
CREATE INDEX "publications_project_created_idx" ON "publications" ("project_id", "created_at" DESC, "id");

CREATE INDEX "publications_project_counts_idx" ON "publications" ("project_id", "state", "delivery_mode", "review_state", "post_id", "scheduled_at", "id");

CREATE INDEX "publication_tags_project_tag_pub_idx" ON "publication_tags" ("project_id", "tag_id", "publication_id");

CREATE INDEX "audit_events_project_entity_created_idx" ON "audit_events" ("project_id", "entity_type", "created_at", "sequence");
