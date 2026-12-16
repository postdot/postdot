-- Removes the token-to-installation binding (ADR-115 review round 2, N5).
-- Binding a device token to its first sending installation turned spam
-- from a rogue installation into unrecoverable silence for the real owner
-- (for example after a reinstall rotates the token). The per-token rate
-- limit across all installations remains the abuse brake.

DROP TABLE IF EXISTS device_bindings;
