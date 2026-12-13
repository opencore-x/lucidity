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
: "${TEST_DATABASE_URL:?Set a disposable local PostgreSQL test database}"
node --input-type=module -e '
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !url.pathname.includes("_test"))
    throw new Error("Release checks require a disposable local _test database");
'
export MIGRATION_TEST_DATABASE_URL="$TEST_DATABASE_URL"
pnpm install --filter @lucidity/api... --frozen-lockfile --ignore-scripts
pnpm --filter @lucidity/api... build
pnpm --filter @lucidity/api --if-present lint
pnpm --filter @lucidity/api test
node --test infra/api/test/*.test.mjs
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git archive HEAD package.json pnpm-lock.yaml apps/api packages/db packages/shared packages/decisions packages/typescript-config infra/api | tar -xf - -C "$stage"
for package in apps/api packages/db packages/shared packages/decisions; do
  cp -a "$package/dist" "$stage/$package/"
  cp -a "$package/node_modules" "$stage/$package/"
done
cp -a node_modules "$stage/"
# Drop dev dependencies and the optional peers pnpm links into drizzle-orm (react-native tree, op-sqlite).
node infra/api/prune-release.mjs "$stage"
# Verify that the deploy-time migrator resolves from the packaged dependency tree.
LUCIDITY_MIGRATOR_MODULE="$stage/infra/api/migrate.mjs" \
  node --input-type=module -e 'await import(process.env.LUCIDITY_MIGRATOR_MODULE)'
printf '%s\n' "$revision" > "$stage/SOURCE_REVISION"
(cd "$stage" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
tar -czf "$archive" -C "$stage" .
(cd "$output" && sha256sum "${archive##*/}" > "${archive##*/}.sha256")
echo "$archive"
