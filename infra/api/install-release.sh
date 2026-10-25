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
