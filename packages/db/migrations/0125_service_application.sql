-- postdot:common
ALTER TABLE service_settings ADD COLUMN encryption_key_id text;
ALTER TABLE service_settings ADD COLUMN nonce blob;
ALTER TABLE service_settings ADD COLUMN ciphertext blob;
