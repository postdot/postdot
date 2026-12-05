-- postdot:common
-- Text a split took out of a post because it is meant for another account and quotes the
-- published post. It waits on the post until the person has posted it.
CREATE TABLE post_pending_quotes (
    project_id text NOT NULL,
    post_id text NOT NULL,
    id text NOT NULL,
    label text NOT NULL,
    text text NOT NULL CHECK (length(trim(text)) > 0),
    created_at bigint NOT NULL,
    PRIMARY KEY (project_id, post_id, id),
    FOREIGN KEY (project_id, post_id) REFERENCES posts (project_id, id) ON DELETE CASCADE
);
