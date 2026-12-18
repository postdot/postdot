-- Rich assistant blocks on shared conversation answers: the display tools
-- (post preview, publication list, calendar extract, performance chart,
-- choices, web sources, saved memory and guideline cards) return a block
-- beside their text. Private Studio sessions keep blocks in the session
-- transcript; shared conversations (Studio panel and the phone) had nowhere
-- to carry them, so only the text committed. This nullable JSON column
-- stores the validated blocks of one assistant answer beside its content.
--
-- Expand-only: older releases ignore the column and show the answer text
-- alone, which is exactly what shared answers carried before.

-- postdot:common
ALTER TABLE "assistant_shared_messages" ADD COLUMN "blocks" text;
