-- How much a bot proposes by itself (ADR-120 §4).
--
-- `initiative` changes how often it proposes, asks and writes first, never what it may do.
-- `initiative_chosen` marks a level its person chose, which nothing moves without their word.
-- `initiative_at` is when it last changed: what happened before says nothing about it.
--
-- Expand-only: older releases ignore these columns.

-- postdot:common
ALTER TABLE "dots" ADD COLUMN "initiative" text NOT NULL DEFAULT 'some' CONSTRAINT "dots_initiative_valid" CHECK("initiative" IN ('little', 'some', 'lot'));
ALTER TABLE "dots" ADD COLUMN "initiative_chosen" integer NOT NULL DEFAULT 0;
ALTER TABLE "dots" ADD COLUMN "initiative_at" bigint NOT NULL DEFAULT 0;
