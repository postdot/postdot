-- Media per thread message (0.8 candidate 9): each continuation message of a
-- thread can carry its own attachments, so the media pinned for an execution
-- need to say which message they belong to.
--
-- The pinned media tables already carry the content path each item satisfies
-- (`/media/0`, or `/thread/0/media/0` for a reply). The new nullable column
-- states the message separately, so the worker selects a reply's own media
-- without reading the destination's own path layout: null is the first
-- message, and 0 upwards is the reply at that index, counted from the first
-- reply. Existing rows keep their meaning: they belong to the first message.
--
-- Expand-only: older releases ignore the column and keep publishing the first
-- message's media, which is what a thread without per-message media means.

-- postdot:common
ALTER TABLE "publication_revision_media" ADD COLUMN "thread_position" bigint;

ALTER TABLE "publication_execution_revision_media" ADD COLUMN "thread_position" bigint;
