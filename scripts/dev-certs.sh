#!/usr/bin/env bash
# Creates the local TLS certificate for PUBLIC_HOST in .dev/tls/ if missing.
# Uses mkcert when installed (locally trusted CA); otherwise a self-signed certificate
# that you need to trust once in your browser or keychain.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

dir="$DEV_DIR/tls"
mkdir -p "$dir"
[ -s "$dir/cert.pem" ] && [ -s "$dir/key.pem" ] && exit 0

if command -v mkcert >/dev/null; then
  mkcert -cert-file "$dir/cert.pem" -key-file "$dir/key.pem" "$PUBLIC_HOST"
else
  umask 077
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
    -keyout "$dir/key.pem" -out "$dir/cert.pem" \
    -subj "/CN=$PUBLIC_HOST" -addext "subjectAltName=DNS:$PUBLIC_HOST" 2>/dev/null
  echo "created a self-signed certificate for $PUBLIC_HOST in $dir (install mkcert for a trusted one)"
fi
