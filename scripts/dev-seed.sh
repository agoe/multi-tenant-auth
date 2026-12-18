#!/usr/bin/env bash
# Development seed (auth-service/src/seed.ts): owner@example.test (owner of test-org, member of
# second-org), superadmin@example.test and viewer@example.test, all with the password
# "correct horse battery staple" and already verified. Idempotent. Needs the migrated database.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets
( auth_env auth_runtime; cd "$ROOT_DIR/auth-service" && node src/seed.ts )
