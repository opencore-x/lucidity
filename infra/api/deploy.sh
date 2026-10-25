#!/usr/bin/env bash
set -euo pipefail

# Run on the host after uploading a verified release, without building there.
cd "${LUCIDITY_API_ROOT:-/opt/apps/lucidity-api}"
root=$(pwd -P)
exec 9>deploy.lock
flock -n 9 || { echo 'Another API deployment is running' >&2; exit 1; }
release=${1:?Usage: deploy.sh /opt/apps/lucidity-api/releases/REVISION [preflight|production]}
mode=${2:-production}
[[ "$release" =~ ^"$root"/releases/[a-f0-9]{40}$ ]] || exit 1
[[ "$mode" == production || "$mode" == preflight ]] || exit 1
[[ -d "$release" && -f api.env ]] || exit 1
(cd "$release" && sha256sum --check --quiet SHA256SUMS)
entry=apps/api/dist/index.js
[[ "$mode" == preflight ]] && entry=infra/api/preflight.mjs
umask 077
backup=$(mktemp -d)
had_previous=false
if [[ -f compose.env ]]; then
  cp compose.env "$backup/compose.env"
  cp compose.yaml "$backup/compose.yaml"
  had_previous=true
fi
cleanup() { rm -rf "$backup"; rm -f compose.env.next; }
trap cleanup EXIT
restore_config() {
  if "$had_previous"; then
    cp "$backup/compose.env" compose.env
    cp "$backup/compose.yaml" compose.yaml
  else
    rm -f compose.env
  fi
}
printf 'API_RELEASE_DIR=%s\nAPI_ENTRY_POINT=%s\n' "$release" "$entry" > compose.env.next
compose() { sudo -n docker compose --env-file "$1" -p lucidity-api -f compose.yaml "${@:2}"; }
# Keep the service configuration tied to the same verified release as its code.
cp "$release/infra/api/compose.yaml" compose.yaml
if ! compose compose.env.next config --quiet; then restore_config; exit 1; fi
if [[ "$mode" == production ]]; then
  # A separate container uses api.env on the host. Failure leaves the serving API alone.
  if ! compose compose.env.next run --rm --no-deps -T --entrypoint node api infra/api/migrate.mjs; then
    restore_config
    echo 'Migration failed; serving API was not replaced' >&2
    exit 1
  fi
fi
mv compose.env.next compose.env
if compose compose.env up -d --wait --wait-timeout 90 api; then
  echo "API healthy: ${release##*/} ($mode)"
else
  if "$had_previous"; then
    restore_config
    compose compose.env up -d --wait --wait-timeout 90 api
    echo 'New API failed health checks; previous release restored' >&2
  else
    compose compose.env stop api
    restore_config
    echo 'Initial API failed health checks; stopped' >&2
  fi
  exit 1
fi
