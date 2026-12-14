-- postdot:common
CREATE TABLE "tiktok_publish_checkpoints" (
    "project_id" text NOT NULL,
    "job_id" text NOT NULL,
    "execution_revision_id" text NOT NULL,
    "publish_id" text NOT NULL,
    "state" text NOT NULL,
    "upload_key_id" text,
    "upload_nonce" blob,
    "upload_ciphertext" blob,
    "uploaded_bytes" bigint NOT NULL DEFAULT 0,
    "created_at" bigint NOT NULL,
    PRIMARY KEY ("project_id", "job_id"),
    FOREIGN KEY ("project_id", "job_id") REFERENCES "jobs" ("project_id", "id") ON DELETE cascade,
    FOREIGN KEY ("project_id", "execution_revision_id") REFERENCES "publication_execution_revisions" ("project_id", "id") ON DELETE cascade,
    CONSTRAINT "tiktok_publish_checkpoints_state" CHECK(
        "state" in ('uploading', 'processing', 'complete', 'failed')
        and ("state" != 'uploading' or ("upload_key_id" is not null and length("upload_nonce") = 12 and length("upload_ciphertext") > 16
            and "upload_nonce" is not null and "upload_ciphertext" is not null))
    )
);
