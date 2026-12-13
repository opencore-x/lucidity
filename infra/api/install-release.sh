#!/usr/bin/env bash
set -euo pipefail

# Sent over authenticated SSH by api-deploy.yml. Only install a verified immutable archive.
revision=${1:?Expected revision}
digest=${2:?Expected archive SHA256}
upload=${3:?Expected upload identifier}
[[ "$revision" =~ ^[a-f0-9]{40}$ && "$digest" =~ ^[a-f0-9]{64}$ && "$upload" =~ ^[0-9]+-[0-9]+$ ]] || exit 1
cd "${LUCIDITY_API_ROOT:-/opt/apps/lucidity-api}"
root=$(pwd -P)
archive="$root/incoming/$revision-$upload.tar.gz"
printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --status
mkdir -p releases
# Each release carries its own node_modules, so unpruned releases fill the disk (failed deploy of 165fd61e).
# Keep the serving release, the one being installed and the two newest others for rollback.
serving=$(sed -n 's/^API_RELEASE_DIR=//p' compose.env 2>/dev/null || true)
kept=0
for old in $(ls -1dt "$root"/releases/* 2>/dev/null); do
  [[ "$old" =~ /releases/[a-f0-9]{40}$ ]] || continue
  [[ "$old" == "$serving" || "$old" == "$root/releases/$revision" ]] && continue
  if (( kept < 2 )); then kept=$((kept + 1)); continue; fi
  rm -rf -- "$old"
done
find releases -mindepth 1 -maxdepth 1 -name '.incoming-*' -mmin +60 -exec rm -rf -- {} +
stage=$(mktemp -d "$root/releases/.incoming-XXXXXX")
trap 'rm -rf "$stage"; rm -f "$archive"' EXIT
tar -xzf "$archive" -C "$stage" --no-same-owner
[[ $(cat "$stage/SOURCE_REVISION") == "$revision" ]] || exit 1
(cd "$stage" && sha256sum --check --quiet SHA256SUMS)
release="$root/releases/$revision"
if [[ -e "$release" ]]; then
  [[ $(cat "$release/SOURCE_REVISION") == "$revision" ]] || exit 1
  (cd "$release" && sha256sum --check --quiet SHA256SUMS)
else
  mv "$stage" "$release"
fi
bash "$release/infra/api/deploy.sh" "$release"
