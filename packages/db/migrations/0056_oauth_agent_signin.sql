-- OAuth 2.1 authorization server for agent sign-in (SPEC-023, ADR-111).
-- Clients register dynamically (RFC 7591), people consent in Studio, and the
-- client receives short-lived access tokens plus rotating refresh tokens.
-- Only SHA-256 hashes of codes and tokens are stored. A grant binds one user,
-- one client, the chosen projects and the granted capabilities (the API key
-- capability names); tokens authenticate through the same guard as API keys.
-- Expand-only: older releases ignore the new tables.

-- postdot:common
CREATE TABLE "oauth_clients" (
    "client_id" text PRIMARY KEY NOT NULL,
    "client_secret_hash" text,
    "name" text NOT NULL,
    "redirect_uris" text NOT NULL,
    "grant_types" text NOT NULL,
    "response_types" text NOT NULL,
    "token_endpoint_auth_method" text NOT NULL,
    "registration_token_hash" text,
    "created_at" bigint NOT NULL
);

CREATE TABLE "oauth_grants" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "client_id" text NOT NULL,
    "client_name" text NOT NULL,
    "project_ids" text NOT NULL,
    "capabilities" text NOT NULL,
    "scope" text NOT NULL,
    "resource" text NOT NULL,
    "created_at" bigint NOT NULL,
    "revoked_at" bigint,
    "last_used_at" bigint,
    "last_client" text
);
CREATE INDEX "oauth_grants_user_idx" ON "oauth_grants" ("user_id", "revoked_at");
CREATE INDEX "oauth_grants_client_idx" ON "oauth_grants" ("client_id");

CREATE TABLE "oauth_authorization_requests" (
    "id" text PRIMARY KEY NOT NULL,
    "client_id" text NOT NULL REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE,
    "user_id" text REFERENCES "user"("id") ON DELETE CASCADE,
    "redirect_uri" text NOT NULL,
    "state" text,
    "code_challenge" text NOT NULL,
    "scope" text NOT NULL DEFAULT '',
    "resource" text,
    "status" text NOT NULL CHECK ("status" IN ('pending', 'approved', 'denied')),
    "grant_id" text REFERENCES "oauth_grants"("id") ON DELETE CASCADE,
    "expires_at" bigint NOT NULL,
    "created_at" bigint NOT NULL,
    "decided_at" bigint
);
CREATE INDEX "oauth_authorization_requests_expiry_idx"
    ON "oauth_authorization_requests" ("status", "expires_at");

CREATE TABLE "oauth_codes" (
    "code_hash" text PRIMARY KEY NOT NULL,
    "request_id" text NOT NULL REFERENCES "oauth_authorization_requests"("id") ON DELETE CASCADE,
    "grant_id" text NOT NULL REFERENCES "oauth_grants"("id") ON DELETE CASCADE,
    "client_id" text NOT NULL,
    "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "redirect_uri" text NOT NULL,
    "code_challenge" text NOT NULL,
    "scope" text NOT NULL,
    "expires_at" bigint NOT NULL,
    "consumed_at" bigint,
    "created_at" bigint NOT NULL
);

CREATE TABLE "oauth_tokens" (
    "id" text PRIMARY KEY NOT NULL,
    "grant_id" text NOT NULL REFERENCES "oauth_grants"("id") ON DELETE CASCADE,
    "family_id" text NOT NULL,
    "access_hash" text NOT NULL,
    "refresh_hash" text,
    "access_expires_at" bigint NOT NULL,
    "refresh_expires_at" bigint,
    "refresh_retired_at" bigint,
    "revoked_at" bigint,
    "created_at" bigint NOT NULL
);
CREATE INDEX "oauth_tokens_family_idx" ON "oauth_tokens" ("family_id", "revoked_at");
CREATE INDEX "oauth_tokens_grant_idx" ON "oauth_tokens" ("grant_id", "revoked_at");
CREATE UNIQUE INDEX "oauth_tokens_access_hash_uidx" ON "oauth_tokens" ("access_hash");
CREATE UNIQUE INDEX "oauth_tokens_refresh_hash_uidx" ON "oauth_tokens" ("refresh_hash");

CREATE TABLE "oauth_device_requests" (
    "device_code_hash" text PRIMARY KEY NOT NULL,
    "user_code_hash" text NOT NULL,
    "client_id" text NOT NULL,
    "client_name" text NOT NULL,
    "scope" text NOT NULL DEFAULT '',
    "resource" text,
    "status" text NOT NULL CHECK ("status" IN ('pending', 'approved', 'denied', 'consumed')),
    "user_id" text REFERENCES "user"("id") ON DELETE CASCADE,
    "grant_id" text REFERENCES "oauth_grants"("id") ON DELETE CASCADE,
    "last_polled_at" bigint,
    "expires_at" bigint NOT NULL,
    "created_at" bigint NOT NULL,
    "decided_at" bigint
);
CREATE UNIQUE INDEX "oauth_device_requests_user_code_hash_uidx"
    ON "oauth_device_requests" ("user_code_hash");
CREATE INDEX "oauth_device_requests_expiry_idx"
    ON "oauth_device_requests" ("status", "expires_at");
