-- Idempotent, non-destructive database setup, part 1: the database and the shared `auth` schema.
--
-- Run as a PostgreSQL superuser (or a role with CREATEROLE and CREATEDB) through
-- scripts/db-setup.sh, which passes these psql variables:
--   db                                         database name
--   auth_migrator_password auth_runtime_password
-- Each app's business schema follows with db/setup-app-schema.sql.
--
-- Creates, if missing: the auth roles, the database, the schema `auth` and its grants.
-- Re-running only (re)applies passwords and grants. Nothing is ever dropped or truncated.

\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- PostgreSQL major version check (minimum documented in docs/PROJECT-STATUS.md).
SELECT current_setting('server_version_num')::int >= 160000 AS pg_version_ok \gset
\if :pg_version_ok
\else
  \echo 'PostgreSQL 16 or newer is required'
  SELECT 1/0;
\endif

-- Login roles without superuser, createdb, createrole or replication rights. NOINHERIT so no
-- privileges arrive indirectly.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', r)
FROM unnest(ARRAY['auth_migrator', 'auth_runtime']) AS r
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

ALTER ROLE auth_migrator PASSWORD :'auth_migrator_password';
ALTER ROLE auth_runtime  PASSWORD :'auth_runtime_password';

-- Database, owned by the setup role (not by any service role).
SELECT format('CREATE DATABASE %I ENCODING ''UTF8'' TEMPLATE template0', :'db')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

-- Only service roles may connect (each app script grants its own). No TEMP for anyone but the owner.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO auth_migrator, auth_runtime', :'db') \gexec
SELECT format('ALTER ROLE %I IN DATABASE %I SET search_path = auth', r, :'db')
FROM unnest(ARRAY['auth_migrator', 'auth_runtime']) AS r \gexec

\connect :"db"
SET client_min_messages = warning;

-- No one but the owner may use the public schema.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION auth_migrator;
ALTER SCHEMA auth OWNER TO auth_migrator;
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO auth_runtime;

-- DML on tables and sequences the migrator creates later, and on the ones that exist.
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA auth
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO auth_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA auth
  GRANT USAGE, SELECT ON SEQUENCES TO auth_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO auth_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA auth TO auth_runtime;
