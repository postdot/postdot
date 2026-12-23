-- The project a conversation was last about, so the history can name it.
--
-- A private conversation belongs to a person and may cross projects, so this
-- is a label, never a permission: every read and write stays keyed by user.
--
-- Expand-only: nullable, and the previous release ignores it.

-- postdot:common
ALTER TABLE "assistant_conversations" ADD COLUMN "project_id" text
    REFERENCES "projects"("id") ON DELETE SET NULL;
