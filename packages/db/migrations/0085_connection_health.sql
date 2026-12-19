-- Connection health per publisher credential (preventive connectivity).
--
-- One row per credential, created on the first fact Postdot learns about it: a
-- completed call, a failure, or a background refresh. Absence of a row means
-- nothing has been observed yet, which reads as healthy: the credential table
-- already carries the state and the access-token expiry.
--
-- The row is the memory the health model needs and the credential table does
-- not have: when the last call worked, why the last one failed, the quota the
-- provider reported, when the refresh token was issued (some providers report a
-- lifetime only at issue time) and when the runtime last touched the grant, so
-- an idle channel can be refreshed before the provider forgets it.
--
-- `retry_after` is the backoff the runtime honours, so a failing provider is not
-- called on every tick. `notified_at`/`notified_reason` keep one personal alert
-- per reason per connection: a person hears about a lapsed grant once, not every
-- hour.
--
-- Expand-only: older releases ignore the table.

-- postdot:common
CREATE TABLE "publisher_credential_health" (
	"credential_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"last_success_at" bigint,
	"last_failure_at" bigint,
	"last_failure_reason" text,
	"last_failure_detail" text,
	"quota_remaining" bigint,
	"quota_limit" bigint,
	"quota_resets_at" bigint,
	"refresh_token_issued_at" bigint,
	"refresh_token_lifetime_ms" bigint,
	"last_maintenance_at" bigint,
	"maintenance_failures" bigint DEFAULT 0 NOT NULL,
	"retry_after" bigint,
	"notified_at" bigint,
	"notified_reason" text,
	"updated_at" bigint NOT NULL,
	FOREIGN KEY ("credential_id") REFERENCES "publisher_credentials"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON UPDATE no action ON DELETE cascade DEFERRABLE INITIALLY IMMEDIATE,
	CONSTRAINT "publisher_credential_health_reason_valid" CHECK("last_failure_reason" is null or "last_failure_reason" in ('unauthorized', 'quota', 'unavailable')),
	CONSTRAINT "publisher_credential_health_failure_valid" CHECK(("last_failure_at" is null and "last_failure_reason" is null) or ("last_failure_at" is not null and "last_failure_reason" is not null)),
	CONSTRAINT "publisher_credential_health_quota_valid" CHECK("quota_remaining" is null or "quota_remaining" >= 0),
	CONSTRAINT "publisher_credential_health_failures_valid" CHECK("maintenance_failures" >= 0)
);

CREATE INDEX "publisher_credential_health_workspace_idx" ON "publisher_credential_health" ("workspace_id", "provider_id");
