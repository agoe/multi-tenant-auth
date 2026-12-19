#!/usr/bin/env bash
# Browser end-to-end tests (Playwright, e2e/) against the running dev stack.
# Start the stack first in another terminal: scripts/dev-start.sh (with Mailpit).
# Runs scripts/dev-seed.sh first (idempotent): the tests use its superadmin, superviewer and owner.
# Each run creates an organization e2e-<time> and e2e-*@example.test users in the dev database;
# the next run removes them first (scripts/e2e-clean.sh, also runnable alone).
# Extra arguments go to Playwright, e.g. scripts/e2e.sh --headed, or --ui.
# Once: pnpm --filter e2e exec playwright install chromium
set -euo pipefail
source "$(dirname "$0")/lib.sh"

for app in account demo; do
  curl -fsk -o /dev/null "$(app_origin "$app")/api/health" ||
    die "$(app_origin "$app") is not up; start the stack with scripts/dev-start.sh"
done
mail="${MAILPIT_URL:-$MAIL_SINK_URL}"
curl -fs -o /dev/null "$mail/api/v1/messages?limit=1" || die "Mailpit read API not reachable at $mail"

# Leftovers of earlier runs go first (E2E_KEEP=1 keeps them, e.g. to look at a failure's data).
[ "${E2E_KEEP:-}" = 1 ] || "$ROOT_DIR/scripts/e2e-clean.sh"
"$ROOT_DIR/scripts/dev-seed.sh" >/dev/null

cd "$ROOT_DIR/e2e"
MAILPIT_URL="$mail" exec node_modules/.bin/playwright test "$@"
