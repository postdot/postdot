-- Who did it for whom. The actor of a fact stays the person; these columns name the agent, key or
-- connected client that acted for them, as "Claude" in "Claude, for Hakim". They are labels to
-- read: no right is ever decided from the name.
--
-- Expand-only: entries written before this release keep null, which means "not recorded" and is
-- shown as before. Older releases ignore the columns.

-- postdot:common
ALTER TABLE "audit_events" ADD COLUMN "via_kind" text;
ALTER TABLE "audit_events" ADD COLUMN "via_name" text;

ALTER TABLE "publication_approval_requests" ADD COLUMN "requested_via_kind" text;
ALTER TABLE "publication_approval_requests" ADD COLUMN "requested_via_name" text;

ALTER TABLE "post_comments" ADD COLUMN "author_via_kind" text;
ALTER TABLE "post_comments" ADD COLUMN "author_via_name" text;
