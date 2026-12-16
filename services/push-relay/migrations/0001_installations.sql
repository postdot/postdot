-- Installation signing keys and replay nonces for the push relay (ADR-115).
--
-- An installation registers its Ed25519 public key once (proof of
-- possession) and signs every push request with the matching private key.
-- The relay verifies signatures against this table and rate-limits per
-- installation. Nonces are single-use: replaying a captured request fails
-- even inside the timestamp window. Rows older than the accepted timestamp
-- skew are deleted opportunistically on each accepted push.
--
-- No device tokens or ciphertext are stored here. Device tokens pass
-- through requests only and are never written down.

CREATE TABLE installations (
    installation_id TEXT PRIMARY KEY,
    -- Raw Ed25519 public key (32 bytes), base64url.
    public_key TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE installation_nonces (
    installation_id TEXT NOT NULL,
    nonce TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (installation_id, nonce)
);

CREATE INDEX installation_nonces_created_idx ON installation_nonces (created_at);
