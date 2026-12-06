-- postdot:common
CREATE TABLE assistant_browser_profiles (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    profile_name text NOT NULL,
    archive_id text NOT NULL,
    encryption_version bigint NOT NULL,
    encryption_key_id text NOT NULL,
    nonce blob NOT NULL,
    ciphertext blob NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    PRIMARY KEY (user_id, profile_name)
);

CREATE UNIQUE INDEX assistant_browser_profiles_archive_id_uidx
    ON assistant_browser_profiles (archive_id);

ALTER TABLE assistant_channel_instructions
    ADD COLUMN created_by_api_key_id text;
