#!/usr/bin/env bash
# Runs all automated tests against a throwaway database on the local PostgreSQL install.
#   1. Drops leftover saas_test_* databases from aborted runs (only that prefix, never anything else).
#   2. Creates saas_test_<run id> with the setup scripts, runs every schema migration (db-migrate.sh all).
#   3. Runs auth-service tests (node:test) and frontend typechecks.
#   4. Starts a test mail sink and the auth service on the run's database, then runs the Spring
#      tests of every module (JUnit) against them. The Spring tests run the Hibernate
#      schema-update step themselves.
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
pids=()
cleanup() {
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  drop_test_db "$DB_NAME"
}
trap cleanup EXIT
echo "== test database $DB_NAME"
"$ROOT_DIR/scripts/db-setup.sh" >/dev/null
"$ROOT_DIR/scripts/db-migrate.sh" all >/dev/null

echo "== auth-service tests"
( auth_env auth_runtime; cd "$ROOT_DIR/auth-service" && pnpm --silent test )

echo "== frontend and package typechecks"
( cd "$ROOT_DIR" && pnpm -r --silent --filter '!auth-service' typecheck )

echo "== Spring tests"
TEST_AUTH_PORT="${TEST_AUTH_PORT:-3101}"
TEST_SINK_PORT="${TEST_SINK_PORT:-3102}"
( cd "$ROOT_DIR/auth-service" && exec node test/mail-sink.ts "$TEST_SINK_PORT" ) >/dev/null 2>&1 &
pids+=("$!")
( auth_env auth_runtime; export AUTH_PORT="$TEST_AUTH_PORT" MAIL_SINK_URL="http://127.0.0.1:$TEST_SINK_PORT"
  cd "$ROOT_DIR/auth-service" && exec node src/server.ts ) >/dev/null 2>&1 &
pids+=("$!")
wait_for "http://127.0.0.1:$TEST_AUTH_PORT/health/ready" 30 || die "test auth service did not start"
( app_env
  export AUTH_SERVICE_URL="http://127.0.0.1:$TEST_AUTH_PORT" TEST_PUBLIC_ORIGIN; TEST_PUBLIC_ORIGIN="$(app_origin account)"
  cd "$ROOT_DIR" && $GRADLE test )
