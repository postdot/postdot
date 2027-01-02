-- postdot:common
CREATE TABLE service_settings (
    service text PRIMARY KEY NOT NULL,
    client_id text NOT NULL
);

CREATE TABLE project_services (
    id text PRIMARY KEY NOT NULL,
    project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    service text NOT NULL,
    connected_by text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    client_id text,
    account text,
    rights text,
    state text NOT NULL CHECK(state IN ('pending','active','reconnect')),
    generation integer NOT NULL DEFAULT 0,
    replace_id text,
    expires_at bigint,
    poll_at bigint,
    interval_ms bigint,
    encryption_key_id text NOT NULL,
    nonce blob,
    ciphertext blob
);
CREATE INDEX project_services_project ON project_services(project_id,service);
CREATE INDEX project_services_person ON project_services(connected_by);
CREATE INDEX project_sources_connection ON project_sources(credential_id);

-- Also covers a connecting person's account disappearing from a shared project.
-- postdot:sqlite
CREATE TRIGGER erase_service_sources AFTER DELETE ON project_services FOR EACH ROW BEGIN
    DELETE FROM project_sources WHERE project_id = OLD.project_id AND credential_id = OLD.id;
END;

-- postdot:postgres
CREATE FUNCTION erase_service_sources() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM project_sources WHERE project_id = OLD.project_id AND credential_id = OLD.id;
    RETURN OLD;
END;
$$;
CREATE TRIGGER erase_service_sources AFTER DELETE ON project_services FOR EACH ROW EXECUTE FUNCTION erase_service_sources();
