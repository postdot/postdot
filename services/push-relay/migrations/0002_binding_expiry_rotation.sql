-- Token bindings, installation expiry and key rotation support (ADR-115
-- review fixes).
--
-- `installations.last_seen_at` is stamped on every accepted push and
-- registration. Installations unused for 90 days are pruned (with their
-- nonces and bindings), so a leaked or abandoned installation id cannot be
-- revived later. `device_bindings` pins each device token (SHA-256 hash,
-- never the raw token) to the first installation that pushes to it: a
-- second installation sending to the same token is rejected, which stops
-- one installation probing another installation's devices.
--
-- Key rotation needs no new tables: `POST /v1/installations` with a new
-- key plus an `x-postdot-rotation-proof` signature from the stored key
-- replaces `public_key` (see README).

ALTER TABLE installations ADD COLUMN last_seen_at INTEGER;

CREATE TABLE device_bindings (
    token_hash TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX device_bindings_installation_idx ON device_bindings (installation_id);
