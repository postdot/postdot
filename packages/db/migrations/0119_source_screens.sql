-- What the screens of project sources need (ADR-119).
--
-- `failure_code` names the problem that `failure_reason` tells in English, so a screen can say it
-- in the language of the person.
-- `removed_at` hides a source at once: it is erased a few seconds later, unless it is taken back.
-- `ours_at` and `ours_by_actor_id` keep who said that everything in the source is theirs.
-- `read_from` is where the last reading really happened: a site that moved is no longer covered.
-- `auto_named` marks a name that came from the source and may follow it.
-- `reads` lists what a turn of a bot read outside, as references and never as text.
-- `because` names the sources that made a bot ask before it acted.
--
-- Expand-only: older releases ignore these columns.

-- postdot:common
ALTER TABLE "project_sources" ADD COLUMN "failure_code" text;
ALTER TABLE "project_sources" ADD COLUMN "removed_at" bigint;
ALTER TABLE "project_sources" ADD COLUMN "ours_at" bigint;
ALTER TABLE "project_sources" ADD COLUMN "ours_by_actor_id" text;
ALTER TABLE "project_sources" ADD COLUMN "read_from" text;
ALTER TABLE "project_sources" ADD COLUMN "auto_named" integer NOT NULL DEFAULT 0;
ALTER TABLE "dot_turns" ADD COLUMN "reads" text;
ALTER TABLE "dot_cards" ADD COLUMN "because" text;
