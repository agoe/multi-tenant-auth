#!/usr/bin/env bash
# Sets a user's platform role: user, superadmin (owner rights in every organization) or
# superviewer (read-only in every organization). Creates the user if needed; the password of a
# new user is read from stdin. Platform roles are never set through the API.
#   scripts/platform-user.sh alice@example.com superadmin
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets
[ $# -eq 2 ] || die "usage: scripts/platform-user.sh <email> <user|superadmin|superviewer>"
( auth_env auth_runtime; cd "$ROOT_DIR/auth-service" && exec node src/platform-user.ts "$1" "$2" )
