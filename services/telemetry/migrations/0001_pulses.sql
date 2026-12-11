-- Telemetry pulses (SPEC-024). Only the validated bucketed fields are stored:
-- no client address, user agent, header or other request metadata column
-- exists, so none can reach storage. Deduplication is by nonce and week.
-- received_day is the receive date as epoch days: day granularity only.
-- CHECK constraints mirror the pulse schema as a second line of defense.
CREATE TABLE pulses (
    week TEXT NOT NULL
        CHECK (week GLOB '[0-9][0-9][0-9][0-9]-W[0-5][0-9]'),
    nonce TEXT NOT NULL
        CHECK (length(nonce) BETWEEN 36 AND 64
            AND nonce NOT GLOB '*[^a-fA-F0-9-]*'),
    received_day INTEGER NOT NULL,
    version_family TEXT NOT NULL
        CHECK (version_family = 'unknown'
            OR (length(version_family) BETWEEN 3 AND 9
                AND version_family NOT GLOB '*[^0-9.]*'
                AND version_family LIKE '%.%')),
    os TEXT NOT NULL
        CHECK (os IN ('linux', 'darwin', 'windows', 'other')),
    database_kind TEXT NOT NULL
        CHECK (database_kind IN ('sqlite', 'postgres')),
    deployment_kind TEXT NOT NULL
        CHECK (deployment_kind IN ('docker', 'other')),
    feature_email INTEGER NOT NULL CHECK (feature_email IN (0, 1)),
    feature_sso INTEGER NOT NULL CHECK (feature_sso IN (0, 1)),
    feature_assistant INTEGER NOT NULL CHECK (feature_assistant IN (0, 1)),
    labs_enabled TEXT NOT NULL
        CHECK (labs_enabled IN ('0', '1-5', '6-20', '21-100', '100+')),
    count_projects TEXT NOT NULL
        CHECK (count_projects IN ('0', '1-5', '6-20', '21-100', '100+')),
    count_members TEXT NOT NULL
        CHECK (count_members IN ('0', '1-5', '6-20', '21-100', '100+')),
    count_publications_per_week TEXT NOT NULL
        CHECK (count_publications_per_week IN ('0', '1-5', '6-20', '21-100', '100+')),
    count_platform_kinds TEXT NOT NULL
        CHECK (count_platform_kinds IN ('0', '1-5', '6-20', '21-100', '100+')),
    PRIMARY KEY (nonce, week)
);
CREATE INDEX idx_pulses_week ON pulses (week);

-- Weekly aggregates rolled up from raw pulses by the daily cron, kept for
-- twelve months after the raw rows are deleted (SPEC-024).
CREATE TABLE weekly_totals (
    week TEXT NOT NULL
        CHECK (week GLOB '[0-9][0-9][0-9][0-9]-W[0-5][0-9]'),
    version_family TEXT NOT NULL,
    os TEXT NOT NULL CHECK (os IN ('linux', 'darwin', 'windows', 'other')),
    database_kind TEXT NOT NULL
        CHECK (database_kind IN ('sqlite', 'postgres')),
    deployment_kind TEXT NOT NULL
        CHECK (deployment_kind IN ('docker', 'other')),
    installations INTEGER NOT NULL CHECK (installations >= 0),
    body_json TEXT NOT NULL,
    PRIMARY KEY (week, version_family, os, database_kind, deployment_kind)
);
CREATE INDEX idx_weekly_totals_week ON weekly_totals (week);
