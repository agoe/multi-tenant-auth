#!/usr/bin/env bash
# Creates missing development secrets in .secrets/ (mode 600). Never overwrites.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

umask 077
mkdir -p "$SECRETS_DIR"
for f in better_auth_secret internal_service_token \
         auth_migrator_password auth_runtime_password \
         app_migrator_password app_runtime_password; do
  if [ ! -s "$SECRETS_DIR/$f" ]; then
    openssl rand -hex 32 > "$SECRETS_DIR/$f"
    echo "created $SECRETS_DIR/$f"
  fi
done
