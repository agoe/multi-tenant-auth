-- Organization codes (owner decisions 2026-12-18): every organization has a unique, immutable
-- 4-character code such as ACME or K2X9: a letter first, then letters or digits. It is the tenant
-- key of the business tables (column org) and names the organization in API paths.
-- Slugs follow the same first-character rule: a lowercase letter.
--
-- Better Auth's CLI creates the nullable column "code" (additionalFields in auth.ts). This file,
-- applied after it by scripts/db-migrate.sh auth, fills it in for existing organizations and
-- makes the database hold the rules: present, the format above, unique, never changed. An insert without
-- a code gets one suggested from the name. Safe to re-run.

CREATE OR REPLACE FUNCTION auth.suggest_organization_code(org_name text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  -- Letters and digits of the name, starting at its first letter.
  chars text := regexp_replace(upper(regexp_replace(translate(coalesce(org_name, ''),
    'ÄÖÜäöüßÀÁÂÃÅàáâãåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕòóôõÙÚÛùúûÇçÑñ',
    'AOUaousAAAAAaaaaaEEEEeeeeIIIIiiiiOOOOooooUUUuuuCcNn'), '[^A-Za-z0-9]', '', 'g')), '^[0-9]+', '');
  base text := rpad(left(chars, 4), 4, 'X');
  candidate text;
  c int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.organization WHERE code = base) THEN RETURN base; END IF;
  -- Keep the first three characters, vary the last.
  FOR c IN 1..36 LOOP
    candidate := left(base, 3) || substr(alphabet, c, 1);
    IF NOT EXISTS (SELECT 1 FROM auth.organization WHERE code = candidate) THEN RETURN candidate; END IF;
  END LOOP;
  LOOP
    candidate := substr(alphabet, 1 + floor(random() * 26)::int, 1)
              || substr(alphabet, 1 + floor(random() * 36)::int, 1)
              || substr(alphabet, 1 + floor(random() * 36)::int, 1)
              || substr(alphabet, 1 + floor(random() * 36)::int, 1);
    IF NOT EXISTS (SELECT 1 FROM auth.organization WHERE code = candidate) THEN RETURN candidate; END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION auth.organization_code_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.code IS NULL THEN
      -- One suggestion at a time, so two inserts in parallel do not pick the same code.
      PERFORM pg_advisory_xact_lock(hashtext('auth.organization.code'));
      NEW.code := auth.suggest_organization_code(NEW.name);
    END IF;
  ELSIF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'organization code cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- Existing organizations, oldest first, get a code from their name.
DO $$
DECLARE
  r record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('auth.organization.code'));
  FOR r IN SELECT id, name FROM auth.organization WHERE code IS NULL ORDER BY "createdAt", id LOOP
    UPDATE auth.organization SET code = auth.suggest_organization_code(r.name) WHERE id = r.id;
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS organization_code ON auth.organization;
CREATE TRIGGER organization_code BEFORE INSERT OR UPDATE ON auth.organization
  FOR EACH ROW EXECUTE FUNCTION auth.organization_code_guard();

ALTER TABLE auth.organization ALTER COLUMN code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS organization_code_key ON auth.organization (code);
ALTER TABLE auth.organization DROP CONSTRAINT IF EXISTS organization_code_format;
ALTER TABLE auth.organization ADD CONSTRAINT organization_code_format CHECK (code ~ '^[A-Z][A-Z0-9]{3}$');
-- NOT VALID: an existing slug that starts with a digit stays readable, but no new one is accepted.
ALTER TABLE auth.organization DROP CONSTRAINT IF EXISTS organization_slug_format;
ALTER TABLE auth.organization ADD CONSTRAINT organization_slug_format
  CHECK (slug ~ '^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$') NOT VALID;
