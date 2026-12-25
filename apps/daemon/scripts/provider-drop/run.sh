#!/bin/sh
# Runs one scenario with a throwaway HOME so no real login, config or ~/.lucidity is touched.
#   run.sh <claude|codex> <scenario> <before|after>
set -e
cd "$(dirname "$0")/../.."
home=$(mktemp -d "${TMPDIR:-/tmp}/provider-drop-home.XXXXXX")
trap 'rm -rf "$home"' EXIT
env -i HOME="$home" TMPDIR="$home" PATH="$PATH" "$(command -v node)" --import tsx scripts/provider-drop/scenarios.mts "$@"
