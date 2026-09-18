#!/usr/bin/env bash
set -euo pipefail
mobile_root="$(cd "$(dirname "$0")/.." && pwd -P)"
test_dir="$(mktemp -d "${TMPDIR:-/tmp}/lucidity-vault-test.XXXXXX")"
trap 'rm -rf "$test_dir"' EXIT
# Keep the module-cache path free of /tmp -> /private/tmp aliases, which can
# crash the current Swift compiler with duplicate DarwinFoundation modules.
mkdir -p "$mobile_root/.expo/vault-swift-cache"
swiftc -module-cache-path "$mobile_root/.expo/vault-swift-cache" \
  "$mobile_root/modules/icloud-vault/ios/VaultFiles.swift" \
  "$mobile_root/scripts/native-tests/VaultFilesTests.swift" \
  -o "$test_dir/vault-tests"
"$test_dir/vault-tests"
