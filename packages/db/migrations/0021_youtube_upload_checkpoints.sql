-- postdot:common
CREATE TABLE "youtube_upload_checkpoints" (
    "project_id" text NOT NULL,
    "job_id" text NOT NULL,
    "execution_revision_id" text NOT NULL,
    "session_key_id" text,
    "session_nonce" blob,
    "session_ciphertext" blob,
    "video_id" text,
    "created_at" bigint NOT NULL,
    PRIMARY KEY ("project_id", "job_id"),
    FOREIGN KEY ("project_id", "job_id") REFERENCES "jobs" ("project_id", "id") ON DELETE cascade,
    FOREIGN KEY ("project_id", "execution_revision_id") REFERENCES "publication_execution_revisions" ("project_id", "id") ON DELETE cascade,
    CONSTRAINT "youtube_upload_checkpoints_state" CHECK(
        ("video_id" is null and "session_key_id" is not null and length("session_nonce") = 12 and length("session_ciphertext") > 16
            and "session_nonce" is not null and "session_ciphertext" is not null)
        or ("video_id" is not null and length("video_id") = 11 and "session_key_id" is null and "session_nonce" is null and "session_ciphertext" is null)
    )
);
