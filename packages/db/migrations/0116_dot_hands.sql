-- What a dot takes care of, what it shows in its conversation, and where it comes from (ADR-118).
--
-- `purpose` is the person's own sentence; without one, a dot carries the whole communication.
-- `block` is something drawn in the conversation, on the line of the tool that showed it: a post, a
-- picture, a comment. It names records, and the clients read them with the person's access.
--
-- Expand-only: older releases ignore both columns.

-- postdot:common
ALTER TABLE "dots" ADD COLUMN "purpose" text;
ALTER TABLE "dot_lines" ADD COLUMN "block" text;
