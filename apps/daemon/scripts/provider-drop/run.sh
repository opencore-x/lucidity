#!/bin/sh
# Runs one scenario with a throwaway HOME so no real login, config or ~/.lucidity is touched.
#   run.sh <claude|codex> <scenario> <before|after>
set -e
cd "$(dirname "$0")/../.."
home=$(mktemp -d "${TMPDIR:-/tmp}/provider-drop-home.XXXXXX")
trap 'rm -rf "$home"' EXIT
node=$(command -v node)
run() { env -i HOME="$home" TMPDIR="$home" PATH="$PATH" DROP_ROOT="$home/fixture" DROP_PHASE="$phase" DROP_SRC="${DROP_SRC:-}" "$node" --import tsx scripts/provider-drop/scenarios.mts "$@"; }
phase=1
if [ "$2" = restart ] || [ "$2" = lostRestart ]; then
  run "$@" || true
  phase=2
fi
run "$@"
