-- postdot:common
ALTER TABLE provider_application_configurations
    ADD COLUMN metered_reads_enabled integer NOT NULL DEFAULT 0 CHECK (metered_reads_enabled IN (0, 1));
ALTER TABLE provider_application_configurations
    ADD COLUMN community_management_enabled integer NOT NULL DEFAULT 0 CHECK (community_management_enabled IN (0, 1));
ALTER TABLE provider_application_configurations
    ADD COLUMN member_feed_read_enabled integer NOT NULL DEFAULT 0 CHECK (member_feed_read_enabled IN (0, 1));
