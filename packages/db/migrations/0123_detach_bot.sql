-- Versions and methods belong to the project. Forget their bot on either
-- direct removal or cascading account deletion, including on an older server.
-- postdot:common
UPDATE post_versions SET dot_id = NULL WHERE dot_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM dots WHERE dots.id = post_versions.dot_id);
UPDATE project_methods SET dot_id = NULL WHERE dot_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM dots WHERE dots.id = project_methods.dot_id);

-- postdot:sqlite
CREATE TRIGGER detach_bot AFTER DELETE ON dots FOR EACH ROW BEGIN
    UPDATE post_versions SET dot_id = NULL WHERE dot_id = OLD.id;
    UPDATE project_methods SET dot_id = NULL WHERE dot_id = OLD.id;
END;

-- postdot:postgres
CREATE FUNCTION detach_bot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE post_versions SET dot_id = NULL WHERE dot_id = OLD.id;
    UPDATE project_methods SET dot_id = NULL WHERE dot_id = OLD.id;
    RETURN OLD;
END;
$$;

CREATE TRIGGER detach_bot AFTER DELETE ON dots FOR EACH ROW EXECUTE FUNCTION detach_bot();
