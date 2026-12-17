#!/usr/bin/env bash
# Clean, reproducible build from a fresh checkout: frozen pnpm lockfile, typecheck, each app's
# frontend production build (served by its Spring app), boot jars with locked dependencies.
# Tests are separate (scripts/test.sh) because they need the local PostgreSQL.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

pnpm install --frozen-lockfile
pnpm -r typecheck
for app in $APPS; do pnpm --filter "$app-frontend" build; done
$GRADLE --quiet clean bootJar
for app in $APPS; do echo "built apps/$app/backend/build/libs/app.jar (includes apps/$app/frontend/dist)"; done
