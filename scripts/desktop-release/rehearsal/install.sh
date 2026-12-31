#!/bin/bash
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == macOS ]]
case "${RUNNER_ARCH:-}:${REHEARSAL_TARGET:-}" in
  ARM64:darwin-arm64)
    digest=24b428fdcd654dc4f149a0f04807fbfbf45177ed85d4d95489c7efde2fdaadc7
    binary_arch=arm64
    ;;
  X64:darwin-x64)
    digest=76be4313f09a188b575a9322d759747751b0205db76fb26d07d367217a006637
    binary_arch=x64
    ;;
  *) echo 'Expected a matching hosted macOS architecture.' >&2; exit 1 ;;
esac
installer_script="$(cd "$(dirname "$0")/.." && pwd)/install-mac.mjs"
cd "$RUNNER_TEMP"
mkdir baseline
cd baseline
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 240 \
  "https://github.com/opencore-x/lucidity-releases/releases/download/desktop-v0.7.0/Lucidity-Code-0.7.0-$REHEARSAL_TARGET.dmg" -o baseline.dmg
printf '%s  baseline.dmg\n' "$digest" | shasum -a 256 --check
node "$installer_script" "$PWD/baseline.dmg" "$PWD/Lucidity Build.app" 0.7.0 "$binary_arch"
