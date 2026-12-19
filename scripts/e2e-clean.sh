#!/usr/bin/env bash
# Removes what the browser tests left in the dev database: organizations with an `e2e-` slug
# (members, invitations and roles go with them), `e2e-*@example.test` users (sessions and
# accounts go with them), the demo data of those organizations, and the customers named "E2E …"
# that e2e/tests/ui.spec.ts creates in the seeded test-org. The seeded users and organizations
# stay. scripts/e2e.sh runs this before every run; run it alone to tidy up after the last one.
# Connects as the runtime roles, like the apps; the auth cache is told through its triggers.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets

as() { # as <role> psql-arguments...
  local role="$1"; shift
  PGPASSWORD="$(cat "$SECRETS_DIR/${role}_password")" psql -X -q -v ON_ERROR_STOP=1 \
    -h "$DB_HOST" -p "$DB_PORT" -U "$role" -d "$DB_NAME" "$@"
}

codes="$(as auth_runtime -At -c "SELECT string_agg(quote_literal(code), ',') FROM auth.organization WHERE slug LIKE 'e2e-%'")"

gone="SELECT id FROM demo.customer WHERE org IN (${codes:-NULL}) OR name LIKE 'E2E %'"
as demo_runtime -At <<SQL
BEGIN;
DELETE FROM demo.project_label WHERE project_id IN (SELECT id FROM demo.project WHERE customer_id IN ($gone));
DELETE FROM demo.project WHERE customer_id IN ($gone);
DELETE FROM demo.customer_contact WHERE customer_id IN ($gone);
WITH c AS (DELETE FROM demo.customer WHERE id IN ($gone) RETURNING 1)
  SELECT 'demo customers removed: ' || count(*) FROM c;
COMMIT;
SQL

as auth_runtime -At <<'SQL'
BEGIN;
WITH o AS (DELETE FROM auth.organization WHERE slug LIKE 'e2e-%' RETURNING 1)
  SELECT 'organizations removed: ' || count(*) FROM o;
WITH u AS (DELETE FROM auth."user" WHERE email LIKE 'e2e-%@example.test' RETURNING 1)
  SELECT 'users removed: ' || count(*) FROM u;
COMMIT;
SQL
