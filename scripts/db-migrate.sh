#!/usr/bin/env bash
# Explicit schema migration step, run with the migration roles only.
#   auth        Better Auth CLI migration of schema `auth` as auth_migrator.
#   <app>       Hibernate schema update of schema <app> as <app>_migrator (profile schema-update).
# Both only add missing tables and columns; neither drops anything.
# Usage: scripts/db-migrate.sh [auth|<app>|all]   (default: all = auth and every SCHEMA_APPS app)
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets
what="${1:-all}"

if [ "$what" = all ] || [ "$what" = auth ]; then
  echo "== auth schema (Better Auth CLI, auth_migrator)"
  ( auth_env auth_migrator; cd "$ROOT_DIR/auth-service" && pnpm --silent migrate )
fi

for app in $SCHEMA_APPS; do
  if [ "$what" = all ] || [ "$what" = "$app" ]; then
    echo "== $app schema (Hibernate ddl-auto=update, ${app}_migrator)"
    ( app_env; cd "$ROOT_DIR" && $GRADLE --quiet ":apps:$app:backend:bootRun" --args='--spring.profiles.active=schema-update' )
  fi
done
