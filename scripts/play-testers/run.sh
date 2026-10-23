#!/usr/bin/env bash
set -euo pipefail
tool_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
if ! node -e 'const p = process.argv[1]; process.exit(require(p + "/node_modules/playwright-core/package.json").version === require(p + "/package.json").dependencies["playwright-core"] ? 0 : 1)' "$tool_dir" 2>/dev/null; then
  npm ci --prefix "$tool_dir" --ignore-scripts --no-audit --no-fund >&2
fi
exec node "$tool_dir/cli.mjs" "$@"
