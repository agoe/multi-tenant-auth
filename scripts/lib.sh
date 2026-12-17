# Shared settings for the development scripts. Source it; do not execute it.
# Every value can be overridden from the environment.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ROOT_DIR
export SECRETS_DIR="${SECRETS_DIR:-$ROOT_DIR/.secrets}"
export DEV_DIR="${DEV_DIR:-$ROOT_DIR/.dev}"

# Service connections (TCP, password auth).
export DB_HOST="${DB_HOST:-127.0.0.1}"
export DB_PORT="${DB_PORT:-5432}"
export DB_NAME="${DB_NAME:-saas_dev}"

# How to reach PostgreSQL as a superuser for db/setup.sql, e.g.
#   PSQL_ADMIN="psql -U postgres"           (macOS Homebrew / Postgres.app)
#   PSQL_ADMIN="sudo -u postgres psql"      (Debian/Ubuntu packages)
PSQL_ADMIN="${PSQL_ADMIN:-psql}"

# Gradle launcher; the wrapper by default.
GRADLE="${GRADLE:-./gradlew}"

# Public origin served by the local nginx.
export PUBLIC_HOST="${PUBLIC_HOST:-app.localhost}"
export PUBLIC_PORT="${PUBLIC_PORT:-8443}"
if [ "$PUBLIC_PORT" = "443" ]; then
  export PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-https://$PUBLIC_HOST}"
else
  export PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-https://$PUBLIC_HOST:$PUBLIC_PORT}"
fi

export AUTH_PORT="${AUTH_PORT:-3001}"
export APP_PORT="${APP_PORT:-8080}"
export VITE_PORT="${VITE_PORT:-5173}"
export MAILPIT_SMTP_PORT="${MAILPIT_SMTP_PORT:-1025}"
export MAILPIT_UI_PORT="${MAILPIT_UI_PORT:-8025}"

die() { echo "error: $*" >&2; exit 1; }

require_secrets() {
  local f
  for f in better_auth_secret internal_service_token \
           auth_migrator_password auth_runtime_password \
           app_migrator_password app_runtime_password; do
    [ -s "$SECRETS_DIR/$f" ] || die "missing secret $SECRETS_DIR/$f (run scripts/dev-secrets.sh)"
  done
}

# Environment for the auth service or the Better Auth CLI as the given role.
auth_env() {
  local role="$1"
  export AUTH_HOST=127.0.0.1
  export AUTH_DB_HOST="$DB_HOST" AUTH_DB_PORT="$DB_PORT" AUTH_DB_NAME="$DB_NAME"
  export AUTH_DB_USER="$role"
  export AUTH_DB_PASSWORD_FILE="$SECRETS_DIR/${role}_password"
  export BETTER_AUTH_SECRET_FILE="$SECRETS_DIR/better_auth_secret"
  export INTERNAL_SERVICE_TOKEN_FILE="$SECRETS_DIR/internal_service_token"
}

# Environment for Spring (see backend/src/main/resources/application.yaml).
app_env() {
  export APP_DB_HOST="$DB_HOST" APP_DB_PORT="$DB_PORT" APP_DB_NAME="$DB_NAME"
  export SECRETS_DIR
  export AUTH_SERVICE_URL="http://127.0.0.1:$AUTH_PORT"
}

# Poll a URL until it returns 2xx or the timeout (seconds) passes.
wait_for() {
  local url="$1" timeout="${2:-60}" i=0
  until curl -fsS -o /dev/null "$url" 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -ge "$timeout" ] && return 1
    sleep 1
  done
}
