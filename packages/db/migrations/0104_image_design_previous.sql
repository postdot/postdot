-- The version of a design before its last change, so that a change made for someone by the
-- assistant, a script or another person can be undone (SPEC-027). One version is kept: undoing
-- twice brings the change back.
--
-- Expand-only: an older release leaves the column alone, and at worst offers an older version.

-- postdot:common
ALTER TABLE "image_designs" ADD COLUMN "previous_json" text;
