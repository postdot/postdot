-- A name for one act of creating a post, chosen by the client.
--
-- A phone gives up waiting after twenty seconds while the server finishes the
-- work; the person presses Publish again and the post went out twice. A second
-- request with the same name returns the post the first one made. Scoped to
-- the person, so nobody can read another member's post by guessing a name.
--
-- Expand-only: nullable, and the previous release ignores it.

-- postdot:common
ALTER TABLE "posts" ADD COLUMN "submission_id" text;

CREATE UNIQUE INDEX "posts_submission_uidx"
    ON "posts" ("project_id", "created_by_actor_id", "submission_id")
    WHERE "submission_id" IS NOT NULL;
