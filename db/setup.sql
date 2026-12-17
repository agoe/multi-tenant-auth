-- Idempotent, non-destructive database setup.
--
-- Run as a PostgreSQL superuser (or a role with CREATEROLE and CREATEDB) through
-- scripts/db-setup.sh, which passes these psql variables:
--   db                       database name
--   auth_migrator_password   app_migrator_password
--   auth_runtime_password    app_runtime_password
--
-- Creates, if missing: the four roles, the database, the schemas `auth` and `app`,
-- and the grants. Re-running only (re)applies passwords and grants. Nothing is
-- ever dropped or truncated.

\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- PostgreSQL major version check (minimum documented in docs/PROJECT-STATUS.md).
SELECT current_setting('server_version_num')::int >= 160000 AS pg_version_ok \gset
\if :pg_version_ok
\else
  \echo 'PostgreSQL 16 or newer is required'
  SELECT 1/0;
\endif

-- Roles. Login roles without superuser, createdb, createrole or replication rights.
-- NOINHERIT so no privileges arrive indirectly.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', r)
FROM unnest(ARRAY['auth_migrator', 'auth_runtime', 'app_migrator', 'app_runtime']) AS r
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

ALTER ROLE auth_migrator PASSWORD :'auth_migrator_password';
ALTER ROLE auth_runtime  PASSWORD :'auth_runtime_password';
ALTER ROLE app_migrator  PASSWORD :'app_migrator_password';
ALTER ROLE app_runtime   PASSWORD :'app_runtime_password';

-- Database, owned by the setup role (not by any service role).
SELECT format('CREATE DATABASE %I ENCODING ''UTF8'' TEMPLATE template0', :'db')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

-- Only the four service roles may connect. No TEMP for anyone but the owner.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO auth_migrator, auth_runtime, app_migrator, app_runtime', :'db') \gexec

-- Default schema per role, so tools that ignore connection options still land in
-- the right schema.
SELECT format('ALTER ROLE %I IN DATABASE %I SET search_path = %I', r, :'db', s)
FROM (VALUES ('auth_migrator', 'auth'), ('auth_runtime', 'auth'),
             ('app_migrator', 'app'), ('app_runtime', 'app')) AS t(r, s) \gexec

\connect :"db"
SET client_min_messages = warning;

-- No one but the owner may use the public schema.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION auth_migrator;
CREATE SCHEMA IF NOT EXISTS app  AUTHORIZATION app_migrator;
-- Keep ownership correct if the schema existed before with another owner.
ALTER SCHEMA auth OWNER TO auth_migrator;
ALTER SCHEMA app  OWNER TO app_migrator;

-- Each runtime role may use only its own schema; never CREATE.
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
REVOKE ALL ON SCHEMA app  FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO auth_runtime;
GRANT USAGE ON SCHEMA app  TO app_runtime;

-- DML on tables and sequences the migrator creates later ...
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA auth
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO auth_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA auth
  GRANT USAGE, SELECT ON SEQUENCES TO auth_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA app
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- ... and on the ones that already exist (re-run after migrations is harmless).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO auth_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA auth TO auth_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO app_runtime;
