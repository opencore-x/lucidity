#!/usr/bin/env bash
set -euo pipefail

# Use a clean Linux amd64 builder, separate from the serving Droplet.
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || {
  echo 'Build dependency archives on Linux amd64' >&2; exit 1;
}
cd "$(git rev-parse --show-toplevel)"
[[ -z $(git status --porcelain) ]] || { echo 'Commit changes before packaging' >&2; exit 1; }
revision=$(git rev-parse HEAD)
output=${1:?Usage: build-release.sh /absolute/output-directory}
[[ "$output" == /* ]] || exit 1
mkdir -p "$output"
archive="$output/lucidity-api-$revision.tar.gz"
[[ ! -e "$archive" ]] || { echo 'Release archive already exists' >&2; exit 1; }
pnpm install --filter @lucidity/api... --frozen-lockfile --ignore-scripts
pnpm --filter @lucidity/api... build
pnpm --filter @lucidity/api test
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git archive HEAD package.json pnpm-lock.yaml apps/api packages/db packages/shared packages/decisions infra/api | tar -xf - -C "$stage"
for package in apps/api packages/db packages/shared packages/decisions; do
  cp -a "$package/dist" "$stage/$package/"
  cp -a "$package/node_modules" "$stage/$package/"
done
cp -a node_modules "$stage/"
printf '%s\n' "$revision" > "$stage/SOURCE_REVISION"
(cd "$stage" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
tar -czf "$archive" -C "$stage" .
sha256sum "$archive" > "$archive.sha256"
echo "$archive"
