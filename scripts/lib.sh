# Shared settings for the development scripts. Source it; do not execute it.
# Every value can be overridden from the environment.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ROOT_DIR

# Local overrides, e.g. other ports: copy dev.env.example to dev.env (not committed) and edit it.
# Lines are KEY=value; a variable already set in the environment wins over the file.
if [ -f "$ROOT_DIR/dev.env" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    key="${line%%=*}" value="${line#*=}"
    [[ "$key" =~ ^[A-Z][A-Z0-9_]*$ ]] || { echo "error: dev.env: bad line: $line" >&2; exit 1; }
    [ -n "${!key+x}" ] || export "$key=$value"
  done <"$ROOT_DIR/dev.env"
  unset line key value
fi
export SECRETS_DIR="${SECRETS_DIR:-$ROOT_DIR/.secrets}"
export DEV_DIR="${DEV_DIR:-$ROOT_DIR/.dev}"

# Apps (apps/<name>/backend + frontend). SCHEMA_APPS have their own business schema and roles.
APPS="${APPS:-account demo}"
SCHEMA_APPS="${SCHEMA_APPS:-demo}"

# Service connections (TCP, password auth).
export DB_HOST="${DB_HOST:-127.0.0.1}"
export DB_PORT="${DB_PORT:-5432}"
export DB_NAME="${DB_NAME:-saas_dev}"

# How to reach PostgreSQL as a superuser for the setup scripts, e.g.
#   PSQL_ADMIN="psql -U postgres"           (macOS Homebrew / Postgres.app)
#   PSQL_ADMIN="sudo -u postgres psql"      (Debian/Ubuntu packages)
PSQL_ADMIN="${PSQL_ADMIN:-psql}"

# Gradle launcher; the wrapper by default.
GRADLE="${GRADLE:-$ROOT_DIR/gradlew}"

# Public origins served by the local nginx: https://<app>.<PUBLIC_DOMAIN>[:PUBLIC_PORT].
# The apps share the session cookie of the parent domain, so they must share PUBLIC_DOMAIN.
export PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-saas.localhost}"
export PUBLIC_PORT="${PUBLIC_PORT:-8443}"
app_host() { echo "$1.$PUBLIC_DOMAIN"; }
app_origin() {
  if [ "$PUBLIC_PORT" = "443" ]; then echo "https://$(app_host "$1")"; else echo "https://$(app_host "$1"):$PUBLIC_PORT"; fi
}

export AUTH_PORT="${AUTH_PORT:-3001}"
export MAILPIT_SMTP_PORT="${MAILPIT_SMTP_PORT:-1025}"
export MAILPIT_UI_PORT="${MAILPIT_UI_PORT:-8025}"
# Mail sink the auth service sends to (Mailpit's HTTP API). Set it to use a sink you run yourself;
# then scripts/dev-start.sh does not start Mailpit.
MAIL_SINK_URL_SET="${MAIL_SINK_URL:+yes}"
export MAIL_SINK_URL="${MAIL_SINK_URL:-http://127.0.0.1:$MAILPIT_UI_PORT}"

# Local ports per app: Spring (read by the app's application.yaml) and Vite.
export DEMO_PORT="${DEMO_PORT:-8080}" ACCOUNT_PORT="${ACCOUNT_PORT:-8081}"
export DEMO_VITE_PORT="${DEMO_VITE_PORT:-5173}" ACCOUNT_VITE_PORT="${ACCOUNT_VITE_PORT:-5174}"
app_port() {
  case "$1" in
    demo) echo "$DEMO_PORT" ;;
    account) echo "$ACCOUNT_PORT" ;;
    *) die "unknown app $1" ;;
  esac
}
vite_port() {
  case "$1" in
    demo) echo "$DEMO_VITE_PORT" ;;
    account) echo "$ACCOUNT_VITE_PORT" ;;
    *) die "unknown app $1" ;;
  esac
}

die() { echo "error: $*" >&2; exit 1; }

secret_names() {
  echo better_auth_secret internal_service_token auth_migrator_password auth_runtime_password
  local app
  for app in $SCHEMA_APPS; do echo "${app}_migrator_password ${app}_runtime_password"; done
}

require_secrets() {
  local f
  for f in $(secret_names); do
    [ -s "$SECRETS_DIR/$f" ] || die "missing secret $SECRETS_DIR/$f (run scripts/dev-secrets.sh)"
  done
}

# Environment for the auth service or the Better Auth CLI as the given role. Better Auth's
# baseURL (links in emails) is the account app; every app origin is trusted.
auth_env() {
  local role="$1" app origins=""
  for app in $APPS; do origins="${origins:+$origins,}$(app_origin "$app")"; done
  export AUTH_HOST=127.0.0.1
  export AUTH_DB_HOST="$DB_HOST" AUTH_DB_PORT="$DB_PORT" AUTH_DB_NAME="$DB_NAME"
  export AUTH_DB_USER="$role"
  export AUTH_DB_PASSWORD_FILE="$SECRETS_DIR/${role}_password"
  export BETTER_AUTH_SECRET_FILE="$SECRETS_DIR/better_auth_secret"
  export INTERNAL_SERVICE_TOKEN_FILE="$SECRETS_DIR/internal_service_token"
  export PUBLIC_BASE_URL; PUBLIC_BASE_URL="$(app_origin account)"
  export AUTH_TRUSTED_ORIGINS="$origins"
  export AUTH_COOKIE_DOMAIN="$PUBLIC_DOMAIN"
}

# Environment for the Spring apps (platform/*/src/main/resources/saas-*.yaml).
app_env() {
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
