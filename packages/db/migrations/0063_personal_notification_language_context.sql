-- Personal notification language and delivery context.
--
-- The signed-in user's chosen interface language is stored on the account so
-- alerts can be rendered in the recipient's language. Deliveries keep the
-- event kind plus a small context (post title, channel name) and render their
-- text at send time. PostgreSQL gets the two lifecycle triggers the SQLite
-- section of 0062 created, so both engines admit and retire personal
-- deliveries identically.

-- postdot:common
ALTER TABLE "user" ADD COLUMN "language" text;

ALTER TABLE "user_notification_deliveries" ADD COLUMN "context_json" text;

-- postdot:postgres
create function user_notification_deliveries_lifecycle_admission_fn() returns trigger language plpgsql as $$
begin
    if NEW.state = 'running' AND OLD.state <> 'running' AND EXISTS (
 SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active'
) then
        SELECT RAISE(IGNORE);
    end if;
    return new;
end
$$;
create trigger user_notification_deliveries_lifecycle_admission before update of state on "user_notification_deliveries"
    for each row execute function user_notification_deliveries_lifecycle_admission_fn();

create function user_notification_deliveries_retirement_insert_fn() returns trigger language plpgsql as $$
begin
    if EXISTS (SELECT 1 FROM resource_lifecycles WHERE kind = 'project' AND resource_id = NEW.project_id AND state <> 'active') then
        SELECT RAISE(IGNORE);
    end if;
    return new;
end
$$;
create trigger user_notification_deliveries_retirement_insert before insert on "user_notification_deliveries"
    for each row execute function user_notification_deliveries_retirement_insert_fn();
