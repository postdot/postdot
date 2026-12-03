-- postdot:common
ALTER TABLE provider_application_configurations
    ADD COLUMN quote_posts_enabled integer NOT NULL DEFAULT 0 CHECK (quote_posts_enabled IN (0, 1));
