#!/usr/bin/env bash
# Clean, reproducible build from a fresh checkout: frozen pnpm lockfile, typecheck,
# frontend production build (served by Spring), Spring boot jar with locked dependencies.
# Tests are separate (scripts/test.sh) because they need the local PostgreSQL.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

pnpm install --frozen-lockfile
pnpm -r typecheck
pnpm --filter frontend build
( cd backend && $GRADLE --quiet clean bootJar )
echo "built backend/build/libs/app.jar (includes frontend/dist as static resources)"
