-- postdot:common
ALTER TABLE publications ADD COLUMN remote_like_revision text;
ALTER TABLE publications ADD COLUMN remote_liked integer;
ALTER TABLE publications ADD COLUMN remote_repost_revision text;
ALTER TABLE publications ADD COLUMN remote_reposted integer;
ALTER TABLE publications ADD COLUMN remote_repost_reference text;

-- Engagement shares the publication's existing platform action fence and lease.
ALTER TABLE publication_remote_pins ADD COLUMN action text NOT NULL DEFAULT 'pin'
    CHECK (action IN ('pin', 'like', 'repost'));
