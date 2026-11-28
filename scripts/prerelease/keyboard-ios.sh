#!/usr/bin/env bash
set -euo pipefail
[[ "${CI:-}" == true ]] || { echo 'Use a disposable CI checkout' >&2; exit 1; }
mkdir -p .context/code-keyboard
node apps/mobile/scripts/code-empty-preview/metro.config.cjs > .context/code-keyboard/metro.log 2>&1 &
metro_pid=$!
simulator_id=''
cleanup() {
  kill "$metro_pid" 2>/dev/null || true
  if [[ -n "$simulator_id" ]]; then
    xcrun simctl shutdown "$simulator_id" || true
    xcrun simctl delete "$simulator_id" || true
  fi
}
trap cleanup EXIT
for attempt in {1..60}; do
  if curl --fail --silent http://localhost:4381/status; then break; fi
  [[ "$attempt" != 60 ]] || exit 1
  sleep 2
done
runtime=$(xcrun simctl list runtimes available -j | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const r=JSON.parse(s).runtimes.filter(r=>r.name.startsWith("iOS")&&r.isAvailable).at(-1);if(!r)process.exit(1);console.log(r.identifier)})')
device=$(xcrun simctl list devicetypes -j | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const d=JSON.parse(s).devicetypes.filter(d=>d.name.startsWith("iPhone")&&d.name.includes("Pro")).at(-1);if(!d)process.exit(1);console.log(d.identifier)})')
simulator_id=$(xcrun simctl create "Lucidity prerelease ${GITHUB_RUN_ID:-local}" "$device" "$runtime")
# Force a software keyboard so a hardware-keyboard default cannot hide the regression.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
xcrun simctl boot "$simulator_id"
xcrun simctl bootstatus "$simulator_id" -b
xcrun simctl install "$simulator_id" .context/code-keyboard/client/Build/Products/Debug-iphonesimulator/Lucidity.app
# The tests launch the installed app by bundle ID. Reclaim the client build before compiling the test runner.
rm -rf -- .context/code-keyboard/client
ruby apps/mobile/scripts/code-empty-preview/create-ui-tests.rb "$(pwd)/.context/code-keyboard/ui-tests"
for size in large accessibility-large; do
  xcrun simctl ui "$simulator_id" content_size "$size"
  xcrun simctl uninstall "$simulator_id" com.lucidity.code-keyboard-tests.xctrunner || true
  xcodebuild test -project .context/code-keyboard/ui-tests/CodeKeyboardUITests.xcodeproj \
    -scheme CodeKeyboardUITests -destination "platform=iOS Simulator,id=$simulator_id" \
    -derivedDataPath .context/code-keyboard/runner -resultBundlePath ".context/code-keyboard/$size.xcresult" \
    COMPILER_INDEX_STORE_ENABLE=NO CODE_SIGNING_ALLOWED=NO 2>&1 | tee ".context/code-keyboard/$size.log"
done
