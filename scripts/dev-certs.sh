#!/usr/bin/env bash
# Creates the local TLS certificate for every app host (<app>.<PUBLIC_DOMAIN>) in .dev/tls/.
# Re-creates it when the host list changes, or when mkcert was installed after a self-signed
# certificate was made. Uses mkcert when installed (locally trusted CA); otherwise a
# self-signed certificate that you need to trust once in your browser or keychain.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

dir="$DEV_DIR/tls"
mkdir -p "$dir"
hosts=""
for app in $APPS; do hosts="$hosts $(app_host "$app")"; done
hosts="${hosts# }"

if command -v mkcert >/dev/null; then issuer=mkcert; else issuer=self-signed; fi
stamp="$issuer: $hosts"

if [ -s "$dir/cert.pem" ] && [ -s "$dir/key.pem" ] && [ "$(cat "$dir/hosts" 2>/dev/null)" = "$stamp" ]; then
  exit 0
fi

if [ "$issuer" = mkcert ]; then
  # shellcheck disable=SC2086
  mkcert -cert-file "$dir/cert.pem" -key-file "$dir/key.pem" $hosts
else
  san=""
  for h in $hosts; do san="${san:+$san,}DNS:$h"; done
  umask 077
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
    -keyout "$dir/key.pem" -out "$dir/cert.pem" \
    -subj "/CN=${hosts%% *}" -addext "subjectAltName=$san" 2>/dev/null
  echo "created a self-signed certificate for $hosts in $dir (install mkcert for a trusted one)"
fi
echo "$stamp" > "$dir/hosts"
