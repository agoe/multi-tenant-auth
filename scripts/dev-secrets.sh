#!/usr/bin/env bash
# Creates missing development secrets in .secrets/ (mode 600). Never overwrites.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

umask 077
mkdir -p "$SECRETS_DIR"
for f in $(secret_names); do
  if [ ! -s "$SECRETS_DIR/$f" ]; then
    openssl rand -hex 32 > "$SECRETS_DIR/$f"
    echo "created $SECRETS_DIR/$f"
  fi
done
