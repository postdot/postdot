-- What a dot owes its person (ADR-118).
--
-- `asked` marks a wake-up the person asked for: a reminder. Postdot delivers `why` itself when the
-- time comes, whatever the dot is doing. `exact` says that they named the hour: it then rings during
-- the quiet hours too.
-- `seen` is what a card showed when it was made, to tell whether the person changed the draft since;
-- `kept` holds the draft that left with a refusal, so it can be taken back.
-- `language` is the one they read Studio in while writing to the dot, for who never chose one.
-- `bots_per_person` is the most bots one person may have; null is the default of Postdot.
--
-- Expand-only: older releases ignore these columns.

-- postdot:common
ALTER TABLE "dot_wakeups" ADD COLUMN "asked" integer NOT NULL DEFAULT 0;
ALTER TABLE "dot_wakeups" ADD COLUMN "exact" integer NOT NULL DEFAULT 1;
ALTER TABLE "dot_cards" ADD COLUMN "seen" text;
ALTER TABLE "dot_cards" ADD COLUMN "kept" text;
ALTER TABLE "dots" ADD COLUMN "language" text;
ALTER TABLE "installation_assistant_config" ADD COLUMN "bots_per_person" integer;
