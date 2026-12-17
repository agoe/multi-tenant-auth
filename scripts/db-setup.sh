#!/usr/bin/env bash
# Idempotent, non-destructive database setup: database, schema auth and one schema per app in
# SCHEMA_APPS, with migrator and runtime roles and grants. Runs as a PostgreSQL superuser (see
# PSQL_ADMIN in scripts/lib.sh). Safe to re-run at any time; it never drops or truncates anything.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets

[[ "$DB_NAME" =~ ^[a-z_][a-z0-9_]*$ ]] || die "DB_NAME must be a lower-case identifier"
secret() { cat "$SECRETS_DIR/$1"; }

# Passwords go through stdin, not the command line.
run_sql() { $PSQL_ADMIN -X -q -v ON_ERROR_STOP=1 -d postgres -f -; }

{
  printf '\\set db %s\n' "$DB_NAME"
  printf '\\set auth_migrator_password %s\n' "$(secret auth_migrator_password)"
  printf '\\set auth_runtime_password %s\n' "$(secret auth_runtime_password)"
  cat "$ROOT_DIR/db/setup-database.sql"
} | run_sql

for app in $SCHEMA_APPS; do
  {
    printf '\\set db %s\n' "$DB_NAME"
    printf '\\set schema %s\n' "$app"
    printf '\\set migrator_password %s\n' "$(secret "${app}_migrator_password")"
    printf '\\set runtime_password %s\n' "$(secret "${app}_runtime_password")"
    cat "$ROOT_DIR/db/setup-app-schema.sql"
  } | run_sql
done

echo "database $DB_NAME ready (schema auth; app schemas: $SCHEMA_APPS)"
