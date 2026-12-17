#!/usr/bin/env bash
# Idempotent, non-destructive database setup: roles, database, schemas, grants.
# Runs db/setup.sql as a PostgreSQL superuser (see PSQL_ADMIN in scripts/lib.sh).
# Safe to re-run at any time; it never drops or truncates anything.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets

[[ "$DB_NAME" =~ ^[a-z_][a-z0-9_]*$ ]] || die "DB_NAME must be a lower-case identifier"

# Passwords go through stdin, not the command line.
{
  printf '\\set db %s\n' "$DB_NAME"
  for r in auth_migrator auth_runtime app_migrator app_runtime; do
    printf '\\set %s_password %s\n' "$r" "$(cat "$SECRETS_DIR/${r}_password")"
  done
  cat "$ROOT_DIR/db/setup.sql"
} | $PSQL_ADMIN -X -q -v ON_ERROR_STOP=1 -d postgres -f -

echo "database $DB_NAME ready (schemas auth, app; roles auth_migrator, auth_runtime, app_migrator, app_runtime)"
