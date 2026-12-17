#!/usr/bin/env bash
# Starts the local development stack as processes, in order, each gated by its health check:
#   mail sink (Mailpit, if installed) -> auth service -> Spring -> Vite -> nginx (TLS).
# Prerequisites, once: scripts/dev-secrets.sh, scripts/db-setup.sh, scripts/db-migrate.sh.
# The stack never migrates on startup. Stop everything with Ctrl-C; logs are in .dev/logs/.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require_secrets
command -v nginx >/dev/null || die "nginx is not installed"

mkdir -p "$DEV_DIR/logs" "$DEV_DIR/nginx-tmp"
"$ROOT_DIR/scripts/dev-certs.sh"

# Job control gives every background process its own process group, so stopping the stack
# also stops grandchildren.
set -m
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in ${pids[@]+"${pids[@]}"}; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

start() { # name, command...
  local name="$1"; shift
  "$@" >"$DEV_DIR/logs/$name.log" 2>&1 &
  pids+=("$!")
}

if command -v mailpit >/dev/null; then
  start mailpit mailpit --listen "127.0.0.1:$MAILPIT_UI_PORT" --smtp "127.0.0.1:$MAILPIT_SMTP_PORT"
  wait_for "http://127.0.0.1:$MAILPIT_UI_PORT/livez" 30 || die "mailpit did not start (see .dev/logs/mailpit.log)"
  echo "mail sink   http://127.0.0.1:$MAILPIT_UI_PORT"
else
  echo "mailpit not installed; the mail sink is needed from P1 on"
fi

( auth_env auth_runtime; cd "$ROOT_DIR/auth-service"; exec node src/server.ts ) >"$DEV_DIR/logs/auth.log" 2>&1 &
pids+=("$!")
wait_for "http://127.0.0.1:$AUTH_PORT/health/ready" 30 || die "auth service not ready (see .dev/logs/auth.log; did you run db-migrate.sh?)"
echo "auth        http://127.0.0.1:$AUTH_PORT (private)"

echo "building Spring"
( cd "$ROOT_DIR/backend" && $GRADLE --quiet bootJar ) || die "Spring build failed"
( app_env; exec java -jar "$ROOT_DIR/backend/build/libs/app.jar" ) >"$DEV_DIR/logs/app.log" 2>&1 &
pids+=("$!")
wait_for "http://127.0.0.1:$APP_PORT/actuator/health/readiness" 180 || die "Spring not ready (see .dev/logs/app.log)"
echo "spring      http://127.0.0.1:$APP_PORT (private)"

( cd "$ROOT_DIR/frontend"; exec node_modules/.bin/vite ) >"$DEV_DIR/logs/vite.log" 2>&1 &
pids+=("$!")
wait_for "http://127.0.0.1:$VITE_PORT/" 60 || die "Vite not ready (see .dev/logs/vite.log)"

sed -e "s|@DEV_DIR@|$DEV_DIR|g" -e "s|@PUBLIC_HOST@|$PUBLIC_HOST|g" -e "s|@PUBLIC_PORT@|$PUBLIC_PORT|g" \
    -e "s|@APP_PORT@|$APP_PORT|g" -e "s|@VITE_PORT@|$VITE_PORT|g" \
    "$ROOT_DIR/dev/nginx/nginx.conf.template" > "$DEV_DIR/nginx.conf"
nginx_args=(-e "$DEV_DIR/logs/nginx-error.log" -c "$DEV_DIR/nginx.conf" -p "$DEV_DIR")
nginx -t -q "${nginx_args[@]}"
start nginx nginx "${nginx_args[@]}"
sleep 1
curl -fsS -o /dev/null --resolve "$PUBLIC_HOST:$PUBLIC_PORT:127.0.0.1" -k "$PUBLIC_BASE_URL/api/health" \
  || die "nginx not serving $PUBLIC_BASE_URL (see .dev/logs/nginx-error.log)"

echo "ready       $PUBLIC_BASE_URL"
# Watch the processes; works with the bash 3.2 that ships with macOS (no wait -n).
all_running() {
  local pid
  for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null || return 1; done
}
while all_running; do sleep 2; done
echo "a process exited; stopping the stack (see .dev/logs/)" >&2
exit 1
