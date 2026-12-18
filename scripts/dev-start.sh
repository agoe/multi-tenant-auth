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
#
# --restart first stops this project's processes still running from an earlier run
# (scripts/dev-stop.sh). Ports and other settings: scripts/lib.sh, overridable in dev.env.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
case "${1:-}" in
  "") ;;
  --restart) "$ROOT_DIR/scripts/dev-stop.sh" ;;
  *) die "usage: scripts/dev-start.sh [--restart]" ;;
esac
require_secrets
command -v nginx >/dev/null || die "nginx is not installed"

mkdir -p "$DEV_DIR/logs" "$DEV_DIR/nginx-tmp"
"$ROOT_DIR/scripts/dev-certs.sh"

# Job control gives every background process its own process group, so stopping the stack
# also stops grandchildren.
set -m
pids=()
names=() # names[i] is the service of pids[i], for messages and its log file
cleanup() {
  trap - EXIT INT TERM
  # The process group first (grandchildren too); the process itself if there is no own group.
  for pid in ${pids[@]+"${pids[@]}"}; do kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

external() { [[ " ${DEV_EXTERNAL:-} " == *" $1 "* ]]; }
wait_external() { # name, url
  echo "waiting for $1 from your IDE at $2 (DEV_EXTERNAL)"
  wait_for "$2" 600 || die "$1 did not come up at $2"
}

# A port someone else already listens on would let the health check answer for the wrong
# process, so refuse to start instead. /dev/tcp works in the bash 3.2 of macOS.
port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
require_port() { # name, port
  if port_in_use "$2"; then
    die "$1: port $2 is already in use. A leftover from an earlier run? Use scripts/dev-start.sh --restart
       (or scripts/dev-stop.sh). Otherwise find it with: lsof -nP -iTCP:$2 -sTCP:LISTEN, or change the port in dev.env"
  fi
}

started() { # name: records the last background process
  pids+=("$!")
  names+=("$1")
}

# Waits for a health URL, but gives up as soon as the process has exited.
wait_started() { # name, url, timeout
  local pid="${pids[${#pids[@]}-1]}" i=0
  until curl -fsS -o /dev/null "$2" 2>/dev/null; do
    kill -0 "$pid" 2>/dev/null || { show_log "$1"; die "$1 exited during startup (see .dev/logs/$1.log)"; }
    i=$((i + 1))
    [ "$i" -ge "$3" ] && { show_log "$1"; die "$1 not ready after $3 s (see .dev/logs/$1.log)"; }
    sleep 1
  done
}

show_log() { # name
  [ -f "$DEV_DIR/logs/$1.log" ] && { echo "--- last lines of .dev/logs/$1.log" >&2; tail -n 20 "$DEV_DIR/logs/$1.log" >&2; }
  return 0
}

start() { # name, command...
  local name="$1"; shift
  "$@" >"$DEV_DIR/logs/$name.log" 2>&1 &
  started "$name"
}

if [ -z "$MAIL_SINK_URL_SET" ]; then
  command -v mailpit >/dev/null || die "mailpit is not installed (https://mailpit.axllent.org/); or set MAIL_SINK_URL to a running sink"
  require_port mailpit "$MAILPIT_UI_PORT"
  require_port mailpit "$MAILPIT_SMTP_PORT"
  start mailpit mailpit --listen "127.0.0.1:$MAILPIT_UI_PORT" --smtp "127.0.0.1:$MAILPIT_SMTP_PORT"
  wait_started mailpit "http://127.0.0.1:$MAILPIT_UI_PORT/livez" 30
  echo "mail sink   http://127.0.0.1:$MAILPIT_UI_PORT"
else
  echo "mail sink   $MAIL_SINK_URL (external)"
fi

if external auth; then
  wait_external "auth service" "http://127.0.0.1:$AUTH_PORT/health/ready"
else
  require_port auth "$AUTH_PORT"
  ( auth_env auth_runtime; cd "$ROOT_DIR/auth-service"; exec node src/server.ts ) >"$DEV_DIR/logs/auth.log" 2>&1 &
  started auth
  wait_started auth "http://127.0.0.1:$AUTH_PORT/health/ready" 30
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
    require_port "$app-spring" "$port"
    ( app_env; exec java -jar "$ROOT_DIR/apps/$app/backend/build/libs/app.jar" ) >"$DEV_DIR/logs/$app-spring.log" 2>&1 &
    started "$app-spring"
    wait_started "$app-spring" "http://127.0.0.1:$port/actuator/health/readiness" 180
  fi
  echo "$app spring  http://127.0.0.1:$port (private)"

  if [ "$DEV_FRONTEND" = built ]; then
    frontend_port="$port" # Spring serves the built frontend
  else
    frontend_port="$vport"
    require_port "$app-vite" "$vport"
    ( cd "$ROOT_DIR/apps/$app/frontend"; PUBLIC_HOST="$host" VITE_PORT="$vport" exec node_modules/.bin/vite ) \
      >"$DEV_DIR/logs/$app-vite.log" 2>&1 &
    started "$app-vite"
    wait_started "$app-vite" "http://127.0.0.1:$vport/" 60
  fi

  sed -e "s|@DEV_DIR@|$DEV_DIR|g" -e "s|@HOST@|$host|g" -e "s|@PUBLIC_PORT@|$PUBLIC_PORT|g" \
      -e "s|@APP_PORT@|$port|g" -e "s|@FRONTEND_PORT@|$frontend_port|g" \
      "$ROOT_DIR/dev/nginx/app-server.conf.template" > "$DEV_DIR/nginx-apps/$app.conf"
done

sed -e "s|@DEV_DIR@|$DEV_DIR|g" -e "s|@PUBLIC_PORT@|$PUBLIC_PORT|g" \
    "$ROOT_DIR/dev/nginx/nginx.conf.template" > "$DEV_DIR/nginx.conf"
nginx_args=(-e "$DEV_DIR/logs/nginx-error.log" -c "$DEV_DIR/nginx.conf" -p "$DEV_DIR")
nginx -t -q "${nginx_args[@]}"
require_port nginx "$PUBLIC_PORT"
start nginx nginx "${nginx_args[@]}"
sleep 1
for app in $APPS; do
  curl -fsS -o /dev/null --resolve "$(app_host "$app"):$PUBLIC_PORT:127.0.0.1" -k "$(app_origin "$app")/api/health" \
    || die "nginx not serving $(app_origin "$app") (see .dev/logs/nginx-error.log)"
  echo "ready       $(app_origin "$app")"
done

# Watch the processes; works with the bash 3.2 that ships with macOS (no wait -n).
# Job control was only needed to give each service its own process group; with it on, bash keeps
# moving later subshells into new groups, which macOS can refuse ("child setpgid ... not
# permitted"). The loop below also avoids subshells: it sets $gone instead of printing.
set +m
gone=""
exited() { # sets gone to the name of the first process that has exited
  local i
  for i in "${!pids[@]}"; do kill -0 "${pids[$i]}" 2>/dev/null || { gone="${names[$i]}"; return 0; }; done
  return 1
}
while ! exited; do sleep 2; done
show_log "$gone"
echo "$gone exited; stopping the stack (see .dev/logs/$gone.log)" >&2
exit 1
