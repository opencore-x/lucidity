#!/usr/bin/env bash
set -euo pipefail

# Run on the host after uploading a verified release, without building there.
cd /opt/apps/lucidity-api
exec 9>deploy.lock
flock -n 9 || { echo 'Another API deployment is running' >&2; exit 1; }
release=${1:?Usage: deploy.sh /opt/apps/lucidity-api/releases/REVISION [preflight|production]}
mode=${2:-production}
[[ "$release" =~ ^/opt/apps/lucidity-api/releases/[a-f0-9]{40}$ ]] || exit 1
[[ "$mode" == production || "$mode" == preflight ]] || exit 1
[[ -d "$release" && -f api.env ]] || exit 1
(cd "$release" && sha256sum --check --quiet SHA256SUMS)
entry=apps/api/dist/index.js
[[ "$mode" == preflight ]] && entry=infra/api/preflight.mjs
umask 077
backup=$(mktemp)
had_previous=false
if [[ -f compose.env ]]; then
  cp compose.env "$backup"
  had_previous=true
fi
trap 'rm -f "$backup"' EXIT
printf 'API_RELEASE_DIR=%s\nAPI_ENTRY_POINT=%s\n' "$release" "$entry" > compose.env.next
compose() { sudo docker compose --env-file "$1" -p lucidity-api -f compose.yaml "${@:2}"; }
compose compose.env.next config --quiet
mv compose.env.next compose.env
if compose compose.env up -d --wait --wait-timeout 90 api; then
  echo "API healthy: ${release##*/} ($mode)"
else
  if "$had_previous"; then
    cp "$backup" compose.env
    compose compose.env up -d --wait --wait-timeout 90 api
    echo 'New API failed health checks; previous release restored' >&2
  else
    compose compose.env stop api
    echo 'Initial API failed health checks; stopped' >&2
  fi
  exit 1
fi
