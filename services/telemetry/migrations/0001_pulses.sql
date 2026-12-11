-- Telemetry pulses (SPEC-024). Only the validated bucketed fields are stored:
-- no client address, user agent, header or other request metadata column
-- exists, so none can reach storage. Deduplication is by nonce and week.
CREATE TABLE pulses (
    week TEXT NOT NULL,
    nonce TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    version_family TEXT NOT NULL,
    os TEXT NOT NULL,
    database_kind TEXT NOT NULL,
    deployment_kind TEXT NOT NULL,
    feature_email INTEGER NOT NULL,
    feature_sso INTEGER NOT NULL,
    feature_assistant INTEGER NOT NULL,
    labs_enabled TEXT NOT NULL,
    count_projects TEXT NOT NULL,
    count_members TEXT NOT NULL,
    count_publications_per_week TEXT NOT NULL,
    count_platform_kinds TEXT NOT NULL,
    PRIMARY KEY (nonce, week)
);
CREATE INDEX idx_pulses_week ON pulses (week);
CREATE INDEX idx_pulses_received_at ON pulses (received_at);
