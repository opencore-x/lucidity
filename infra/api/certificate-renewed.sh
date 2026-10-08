#!/usr/bin/env sh
set -eu
# Certbot deploy hook. Give only Caddy access to the private key, including renewals.
[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/lucidity-api ] || exit 0
install -d -o root -g caddy -m 0750 /etc/caddy/certs/lucidity-api
install -o root -g caddy -m 0640 "$RENEWED_LINEAGE/fullchain.pem" /etc/caddy/certs/lucidity-api/fullchain.pem
install -o root -g caddy -m 0640 "$RENEWED_LINEAGE/privkey.pem" /etc/caddy/certs/lucidity-api/privkey.pem
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
