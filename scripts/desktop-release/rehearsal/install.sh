#!/bin/bash
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "$RUNNER_ARCH" == ARM64 && "$RUNNER_OS" == macOS ]]
cd "$RUNNER_TEMP"
mkdir baseline
cd baseline
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 240 \
  https://github.com/opencore-x/lucidity-releases/releases/download/desktop-v0.7.0/Lucidity-Code-0.7.0-darwin-arm64.dmg -o baseline.dmg
echo '24b428fdcd654dc4f149a0f04807fbfbf45177ed85d4d95489c7efde2fdaadc7  baseline.dmg' | shasum -a 256 --check
hdiutil attach -readonly -nobrowse -mountpoint "$PWD/mount" baseline.dmg
trap 'hdiutil detach "$PWD/mount"' EXIT
app='Lucidity Build.app'
ditto "mount/$app" "$app"
codesign --verify --deep --strict "$app"
spctl --assess --type execute "$app"
lipo "$app/Contents/MacOS/Lucidity Build" -verify_arch arm64
[[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" == 0.7.0 ]]
