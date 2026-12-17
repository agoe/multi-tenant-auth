#!/usr/bin/env bash
# Browser end-to-end tests (Playwright, e2e/) against the running dev stack.
# Start the stack first in another terminal: scripts/dev-start.sh (with Mailpit).
# Each run signs up a new e2e-*@example.test user in the dev database.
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

cd "$ROOT_DIR/e2e"
MAILPIT_URL="$mail" exec node_modules/.bin/playwright test "$@"
