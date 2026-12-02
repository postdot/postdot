-- Platform-side removal of a published publication (GitHub #94, ADR-107).
-- Records fenced external removal state and outcome on the publication and
-- per-message removal checkpoints on thread messages. Expand-only: the previous
-- release ignores the new nullable columns.

-- postdot:common
ALTER TABLE "publications" ADD "remote_removal_state" text;

ALTER TABLE "publications" ADD "remote_removed_at" bigint;

ALTER TABLE "publications" ADD "remote_removed_by_actor_id" text;

ALTER TABLE "publications" ADD "remote_removal_error" text;

ALTER TABLE "publications" ADD "remote_removal_requires_reconnect" bigint DEFAULT 0 NOT NULL;

ALTER TABLE "publications" ADD "remote_removal_claim_token" text;

ALTER TABLE "publications" ADD "remote_removal_lease_expires_at" bigint;

ALTER TABLE "publications" ADD "remote_removal_effect_started_at" bigint;

ALTER TABLE "publications" ADD "remote_removal_requested_at" bigint;

ALTER TABLE "publications" ADD "remote_removal_requested_by_actor_id" text;

ALTER TABLE "publication_thread_messages" ADD "remote_removed_at" bigint;
