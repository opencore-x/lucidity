#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../apps/desktop"
fixture_home=$(mktemp -d "${TMPDIR:-/tmp}/lucidity-offline-desktop.XXXXXXXX")
trap 'rm -rf -- "$fixture_home"' EXIT
offline_tests() {
  env HOME="$fixture_home" LUCIDITY_OFFLINE_FIXTURE_ROOT="$fixture_home" \
    XDG_CONFIG_HOME="$fixture_home" XDG_DATA_HOME="$fixture_home" TMPDIR="$fixture_home" \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null TSX_TSCONFIG_PATH="$PWD/tsconfig.json" \
    node --import tsx --import ../../scripts/offline-desktop/no-network.mjs \
    --test --test-concurrency=1 "$@"
}
offline_tests --test-timeout=40000 ../../scripts/offline-desktop/baseline.test.ts \
  ../../scripts/offline-desktop/offline.test.ts ../../scripts/offline-desktop/settingsReconnect.test.ts \
  ../../scripts/offline-desktop/hostRead.test.ts ../../scripts/offline-desktop/hostReadStartup.test.ts \
  ../../scripts/offline-desktop/hostReadRenewal.test.ts \
  ../../scripts/offline-desktop/discovery.test.ts ../../scripts/offline-desktop/hostReadDrops.test.ts \
  ../../scripts/offline-desktop/hostWrite.test.ts \
  ../../scripts/offline-desktop/directWriteDoor.test.ts \
  ../../scripts/offline-desktop/directFirst.test.ts \
  ../../scripts/offline-desktop/keptWrites.test.ts \
  ../../scripts/offline-desktop/mainSameMac.test.ts
offline_tests --test-timeout=90000 ../../scripts/offline-desktop/wifiSend.test.ts
