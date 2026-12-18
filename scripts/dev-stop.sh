#!/usr/bin/env bash
# Stops processes of the local development stack, also ones left over from an earlier run.
#   scripts/dev-stop.sh                 everything (same as: all)
#   scripts/dev-stop.sh nginx auth      only these; names: mailpit, auth, nginx, <app> (Spring
#                                       and Vite), <app>-spring, <app>-vite
# A service is found by the process listening on its port (scripts/lib.sh, dev.env). A process is
# stopped only if its command line shows it is this project's; anything else on the port is
# reported and left alone.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
command -v lsof >/dev/null || die "lsof is not installed"

# name -> lines "service port pattern" (pattern: an extended regex the listener's command line
# must match)
targets() {
  local name="$1" app
  case "$name" in
    mailpit) echo "mailpit $MAILPIT_UI_PORT mailpit"; echo "mailpit $MAILPIT_SMTP_PORT mailpit" ;;
    auth) echo "auth $AUTH_PORT src/server\.ts" ;;
    nginx) echo "nginx $PUBLIC_PORT nginx.*$DEV_DIR" ;;
    *-spring) app="${name%-spring}"; echo "$name $(app_port "$app") $ROOT_DIR/apps/$app/backend/build/libs/app\.jar" ;;
    *-vite) app="${name%-vite}"; echo "$name $(vite_port "$app") vite" ;;
    *) targets "$name-spring"; targets "$name-vite" ;;
  esac
}

stop_port() { # name, port, pattern
  local name="$1" port="$2" pattern="$3" pid cmd stopped=() i
  for pid in $(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true); do
    cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
    [ -n "$cmd" ] || continue
    if [[ "$cmd" =~ $pattern ]]; then
      kill -TERM "$pid" 2>/dev/null && stopped+=("$pid")
    else
      echo "port $port ($name) is held by PID $pid, which is not this project's: $cmd" >&2
      echo "  not stopping it; stop it yourself or move $name to another port in dev.env" >&2
    fi
  done
  [ "${#stopped[@]}" -gt 0 ] || return 0
  # Wait up to 15 s for the port to be free; Spring shuts down gracefully.
  for i in $(seq 1 30); do
    lsof -nP -t -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || { echo "stopped $name (port $port)"; return 0; }
    sleep 0.5
  done
  for pid in "${stopped[@]}"; do kill -KILL "$pid" 2>/dev/null || true; done
  echo "stopped $name (port $port, forced)"
}

names=("$@")
if [ "${#names[@]}" -eq 0 ] || [ "${names[0]}" = all ]; then
  names=(nginx)
  for app in $APPS; do names+=("$app-vite" "$app-spring"); done
  names+=(auth)
  # A mail sink you run yourself (MAIL_SINK_URL set) is not the stack's.
  [ -n "$MAIL_SINK_URL_SET" ] || names+=(mailpit)
fi
for name in "${names[@]}"; do
  case "$name" in
    mailpit | auth | nginx) ;;
    *-spring | *-vite) [[ " $APPS " == *" ${name%-*} "* ]] || die "unknown service $name" ;;
    *) [[ " $APPS " == *" $name "* ]] || die "unknown service $name (mailpit, auth, nginx, <app>, <app>-spring, <app>-vite)" ;;
  esac
done
for name in "${names[@]}"; do
  while read -r service port pattern; do stop_port "$service" "$port" "$pattern"; done < <(targets "$name")
done
