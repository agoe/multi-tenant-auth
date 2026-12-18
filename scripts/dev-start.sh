#!/usr/bin/env bash
# Starts the local development stack as processes, in order, each gated by its health check:
#   mail sink (Mailpit, if installed) -> auth service -> per app: Spring, Vite -> nginx (TLS).
# Every app is served at https://<app>.<PUBLIC_DOMAIN>:<PUBLIC_PORT>.
# Prerequisites, once: scripts/dev-secrets.sh, scripts/db-setup.sh, scripts/db-migrate.sh.
# The stack never migrates on startup. Stop everything with Ctrl-C; logs are in .dev/logs/.
#
# DEV_FRONTEND=built serves each app's production frontend build from Spring instead of Vite, as
# in production: Spring's security headers and strict CSP then apply to the pages (no hot reload).
#
# DEV_EXTERNAL="auth demo" leaves those services out (auth, or an app name for its Spring backend):
# start them yourself, e.g. in the IDE's debugger (.run/ configurations); the script waits for them.
# DEV_LOG_SQL=true and DEV_LOG_AUTH=true turn on development logging (GETTING-STARTED).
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

external() { [[ " ${DEV_EXTERNAL:-} " == *" $1 "* ]]; }
wait_external() { # name, url
  echo "waiting for $1 from your IDE at $2 (DEV_EXTERNAL)"
  wait_for "$2" 600 || die "$1 did not come up at $2"
}

start() { # name, command...
  local name="$1"; shift
  "$@" >"$DEV_DIR/logs/$name.log" 2>&1 &
  pids+=("$!")
}

if [ -z "$MAIL_SINK_URL_SET" ]; then
  command -v mailpit >/dev/null || die "mailpit is not installed (https://mailpit.axllent.org/); or set MAIL_SINK_URL to a running sink"
  start mailpit mailpit --listen "127.0.0.1:$MAILPIT_UI_PORT" --smtp "127.0.0.1:$MAILPIT_SMTP_PORT"
  wait_for "http://127.0.0.1:$MAILPIT_UI_PORT/livez" 30 || die "mailpit did not start (see .dev/logs/mailpit.log)"
  echo "mail sink   http://127.0.0.1:$MAILPIT_UI_PORT"
else
  echo "mail sink   $MAIL_SINK_URL (external)"
fi

if external auth; then
  wait_external "auth service" "http://127.0.0.1:$AUTH_PORT/health/ready"
else
  ( auth_env auth_runtime; cd "$ROOT_DIR/auth-service"; exec node src/server.ts ) >"$DEV_DIR/logs/auth.log" 2>&1 &
  pids+=("$!")
  wait_for "http://127.0.0.1:$AUTH_PORT/health/ready" 30 || die "auth service not ready (see .dev/logs/auth.log; did you run db-migrate.sh?)"
fi
echo "auth        http://127.0.0.1:$AUTH_PORT (private)"

DEV_FRONTEND="${DEV_FRONTEND:-vite}"
case "$DEV_FRONTEND" in vite | built) ;; *) die "DEV_FRONTEND must be vite or built" ;; esac
if [ "$DEV_FRONTEND" = built ]; then
  echo "building frontends (DEV_FRONTEND=built)"
  for app in $APPS; do ( cd "$ROOT_DIR" && pnpm --silent --filter "$app-frontend" build ) || die "$app frontend build failed"; done
fi

echo "building Spring apps"
( cd "$ROOT_DIR" && $GRADLE --quiet bootJar ) || die "Spring build failed"

rm -rf "$DEV_DIR/nginx-apps" && mkdir -p "$DEV_DIR/nginx-apps"
for app in $APPS; do
  port="$(app_port "$app")" vport="$(vite_port "$app")" host="$(app_host "$app")"

  if external "$app"; then
    wait_external "$app Spring" "http://127.0.0.1:$port/actuator/health/readiness"
  else
    ( app_env; exec java -jar "$ROOT_DIR/apps/$app/backend/build/libs/app.jar" ) >"$DEV_DIR/logs/$app-spring.log" 2>&1 &
    pids+=("$!")
    wait_for "http://127.0.0.1:$port/actuator/health/readiness" 180 || die "$app Spring not ready (see .dev/logs/$app-spring.log)"
  fi
  echo "$app spring  http://127.0.0.1:$port (private)"

  if [ "$DEV_FRONTEND" = built ]; then
    frontend_port="$port" # Spring serves the built frontend
  else
    frontend_port="$vport"
    ( cd "$ROOT_DIR/apps/$app/frontend"; PUBLIC_HOST="$host" VITE_PORT="$vport" exec node_modules/.bin/vite ) \
      >"$DEV_DIR/logs/$app-vite.log" 2>&1 &
    pids+=("$!")
    wait_for "http://127.0.0.1:$vport/" 60 || die "$app Vite not ready (see .dev/logs/$app-vite.log)"
  fi

  sed -e "s|@DEV_DIR@|$DEV_DIR|g" -e "s|@HOST@|$host|g" -e "s|@PUBLIC_PORT@|$PUBLIC_PORT|g" \
      -e "s|@APP_PORT@|$port|g" -e "s|@FRONTEND_PORT@|$frontend_port|g" \
      "$ROOT_DIR/dev/nginx/app-server.conf.template" > "$DEV_DIR/nginx-apps/$app.conf"
done

sed -e "s|@DEV_DIR@|$DEV_DIR|g" -e "s|@PUBLIC_PORT@|$PUBLIC_PORT|g" \
    "$ROOT_DIR/dev/nginx/nginx.conf.template" > "$DEV_DIR/nginx.conf"
nginx_args=(-e "$DEV_DIR/logs/nginx-error.log" -c "$DEV_DIR/nginx.conf" -p "$DEV_DIR")
nginx -t -q "${nginx_args[@]}"
start nginx nginx "${nginx_args[@]}"
sleep 1
for app in $APPS; do
  curl -fsS -o /dev/null --resolve "$(app_host "$app"):$PUBLIC_PORT:127.0.0.1" -k "$(app_origin "$app")/api/health" \
    || die "nginx not serving $(app_origin "$app") (see .dev/logs/nginx-error.log)"
  echo "ready       $(app_origin "$app")"
done

# Watch the processes; works with the bash 3.2 that ships with macOS (no wait -n).
all_running() {
  local pid
  for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null || return 1; done
}
while all_running; do sleep 2; done
echo "a process exited; stopping the stack (see .dev/logs/)" >&2
exit 1
