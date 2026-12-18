-- Personal notification language and delivery context.
--
-- The signed-in user's chosen interface language is stored on the account so
-- alerts can be rendered in the recipient's language. Deliveries keep the
-- event kind plus a small context (post title, channel name) and render their
-- text at send time. Both columns exist on either engine, so this migration
-- carries no engine section of its own; the lifecycle triggers live with the
-- table they guard, in 0062.

-- postdot:common
ALTER TABLE "user" ADD COLUMN "language" text;

ALTER TABLE "user_notification_deliveries" ADD COLUMN "context_json" text;
