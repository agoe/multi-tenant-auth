#!/usr/bin/env bash
# Development seed: a verified user (owner@example.test / "correct horse battery staple")
# owning the organization "test-org". Idempotent. Needs the migrated database, not the stack.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets
( auth_env auth_runtime; cd "$ROOT_DIR/auth-service" && node src/seed.ts )
