-- Change notifications for the auth service's authorization cache (docs/architecture/AUTH-SERVICE.md,
-- "Authorization cache"). Every insert, update and delete on the tables the cache reads sends a
-- NOTIFY on channel auth_cache with the keys that changed; the auth service evicts exactly those
-- entries. Applied by scripts/db-migrate.sh auth as auth_migrator (the tables' owner) after the
-- Better Auth CLI migration; safe to re-run.
--
-- Payloads hold only IDs, never session tokens: any database role can LISTEN on any channel.

CREATE OR REPLACE FUNCTION auth.notify_cache_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  -- One IF branch per table: a record field is resolved only in the branch that runs.
  IF TG_TABLE_NAME = 'session' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'session', 'id', r.id, 'user', r."userId")::text);
  ELSIF TG_TABLE_NAME = 'user' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'user', 'user', r.id)::text);
  ELSIF TG_TABLE_NAME = 'member' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'member', 'user', r."userId", 'org', r."organizationId")::text);
    -- A membership moved to another user or organization: the old keys change too.
    IF TG_OP = 'UPDATE' AND (OLD."userId" IS DISTINCT FROM NEW."userId" OR OLD."organizationId" IS DISTINCT FROM NEW."organizationId") THEN
      PERFORM pg_notify('auth_cache', json_build_object('t', 'member', 'user', OLD."userId", 'org', OLD."organizationId")::text);
    END IF;
  ELSIF TG_TABLE_NAME = 'organization' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'organization', 'org', r.id)::text);
  ELSIF TG_TABLE_NAME = 'invitation' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'invitation', 'email', lower(r.email), 'org', r."organizationId")::text);
    IF TG_OP = 'UPDATE' AND (lower(OLD.email) IS DISTINCT FROM lower(NEW.email) OR OLD."organizationId" IS DISTINCT FROM NEW."organizationId") THEN
      PERFORM pg_notify('auth_cache', json_build_object('t', 'invitation', 'email', lower(OLD.email), 'org', OLD."organizationId")::text);
    END IF;
  ELSIF TG_TABLE_NAME = 'organizationRole' THEN
    PERFORM pg_notify('auth_cache', json_build_object('t', 'organizationRole', 'org', r."organizationId")::text);
    IF TG_OP = 'UPDATE' AND OLD."organizationId" IS DISTINCT FROM NEW."organizationId" THEN
      PERFORM pg_notify('auth_cache', json_build_object('t', 'organizationRole', 'org', OLD."organizationId")::text);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION auth.notify_cache_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('auth_cache', json_build_object('t', 'all')::text);
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['session', 'user', 'member', 'organization', 'organizationRole', 'invitation'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cache_change ON auth.%I', t);
    EXECUTE format(
      'CREATE TRIGGER cache_change AFTER INSERT OR UPDATE OR DELETE ON auth.%I FOR EACH ROW EXECUTE FUNCTION auth.notify_cache_change()',
      t
    );
  END LOOP;
  -- TRUNCATE skips row triggers; one statement trigger per table clears the whole cache.
  FOREACH t IN ARRAY ARRAY['session', 'user', 'member', 'organization', 'organizationRole', 'invitation'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cache_truncate ON auth.%I', t);
    EXECUTE format(
      'CREATE TRIGGER cache_truncate AFTER TRUNCATE ON auth.%I FOR EACH STATEMENT EXECUTE FUNCTION auth.notify_cache_truncate()',
      t
    );
  END LOOP;
END;
$$;

-- A user's open invitations are looked up by email (Better Auth stores it in lower case); without
-- this index every lookup reads the whole table.
CREATE INDEX IF NOT EXISTS invitation_email_idx ON auth.invitation (email);
