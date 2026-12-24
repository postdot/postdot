-- Whether the server draws image designs for the assistant, agents, the CLI and the API
-- (SPEC-027). On by default; an administrator turns it off to spare the memory it takes.
--
-- Expand-only: an older release ignores the column and keeps drawing.

-- postdot:common
ALTER TABLE "installation_media_settings" ADD COLUMN "draw_designs" integer NOT NULL DEFAULT 1 CHECK("draw_designs" IN (0, 1));
