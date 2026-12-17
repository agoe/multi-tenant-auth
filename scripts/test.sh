#!/usr/bin/env bash
# Runs all automated tests against a throwaway database on the local PostgreSQL install.
#   1. Drops leftover saas_test_* databases from aborted runs (only that prefix, never anything else).
#   2. Creates saas_test_<run id> with the setup scripts, runs the auth CLI migration.
#   3. Runs auth-service tests (node:test), frontend typechecks, Spring tests of every module (JUnit).
#      The Spring tests run the Hibernate schema-update step themselves.
#   4. Drops the run's database, also on failure.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets

admin_sql() { $PSQL_ADMIN -X -q -v ON_ERROR_STOP=1 -d postgres -At -c "$1"; }
drop_test_db() {
  [[ "$1" =~ ^saas_test_[a-z0-9_]+$ ]] || die "refusing to drop $1"
  admin_sql "DROP DATABASE IF EXISTS \"$1\" WITH (FORCE)"
}

for leftover in $(admin_sql "SELECT datname FROM pg_database WHERE datname LIKE 'saas\_test\_%'"); do
  echo "dropping leftover test database $leftover"
  drop_test_db "$leftover"
done

export DB_NAME="saas_test_$(date +%s)_$$"
trap 'drop_test_db "$DB_NAME"' EXIT
echo "== test database $DB_NAME"
"$ROOT_DIR/scripts/db-setup.sh" >/dev/null
"$ROOT_DIR/scripts/db-migrate.sh" auth >/dev/null

echo "== auth-service tests"
( auth_env auth_runtime; cd "$ROOT_DIR/auth-service" && pnpm --silent test )

echo "== frontend typechecks"
for app in $APPS; do ( cd "$ROOT_DIR/apps/$app/frontend" && pnpm --silent typecheck ); done

echo "== Spring tests"
( app_env; cd "$ROOT_DIR" && $GRADLE test )
