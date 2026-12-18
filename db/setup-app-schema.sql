-- Idempotent, non-destructive database setup, part 2: one app's business schema.
--
-- Run after db/setup-database.sql through scripts/db-setup.sh, once per app with a schema,
-- with these psql variables:
--   db                  database name
--   schema              the app's schema, e.g. demo; roles are <schema>_migrator and <schema>_runtime
--   migrator_password   runtime_password
--
-- The migrator owns the schema (DDL). The runtime role gets DML only, on this schema only.

\set ON_ERROR_STOP on
SET client_min_messages = warning;

SELECT :'schema' ~ '^[a-z][a-z0-9_]*$' AND :'schema' NOT IN ('auth', 'public') AS schema_ok \gset
\if :schema_ok
\else
  \echo 'schema must be a lower-case identifier other than auth or public'
  SELECT 1/0;
\endif

SELECT :'schema' || '_migrator' AS migrator, :'schema' || '_runtime' AS runtime \gset

SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT', r)
FROM unnest(ARRAY[:'migrator', :'runtime']) AS r
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) \gexec

SELECT format('ALTER ROLE %I PASSWORD %L', :'migrator', :'migrator_password') \gexec
SELECT format('ALTER ROLE %I PASSWORD %L', :'runtime', :'runtime_password') \gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO %I, %I', :'db', :'migrator', :'runtime') \gexec
SELECT format('ALTER ROLE %I IN DATABASE %I SET search_path = %I', r, :'db', :'schema')
FROM unnest(ARRAY[:'migrator', :'runtime']) AS r \gexec

\connect :"db"
SET client_min_messages = warning;

SELECT format('CREATE SCHEMA IF NOT EXISTS %I AUTHORIZATION %I', :'schema', :'migrator') \gexec
SELECT format('ALTER SCHEMA %I OWNER TO %I', :'schema', :'migrator') \gexec
SELECT format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', :'schema') \gexec
SELECT format('GRANT USAGE ON SCHEMA %I TO %I', :'schema', :'runtime') \gexec

SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
              :'migrator', :'schema', :'runtime') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO %I',
              :'migrator', :'schema', :'runtime') \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', :'schema', :'runtime') \gexec
SELECT format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO %I', :'schema', :'runtime') \gexec

-- Trigram indexes for substring search (e.g. the customer name search). pg_trgm is a trusted
-- extension, but creating it needs CREATE on the database, which the app roles do not have.
-- One copy per database, in its own schema `extensions` (public is closed to the app roles);
-- indexes name its operator class as extensions.gin_trgm_ops.
CREATE SCHEMA IF NOT EXISTS extensions;
REVOKE ALL ON SCHEMA extensions FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
SELECT format('GRANT USAGE ON SCHEMA extensions TO %I, %I', :'migrator', :'runtime') \gexec
