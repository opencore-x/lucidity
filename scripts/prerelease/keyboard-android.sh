#!/usr/bin/env bash
set -euo pipefail
[[ "${CI:-}" == true ]] || { echo 'Use a disposable CI emulator' >&2; exit 1; }
mkdir -p .context/code-keyboard/android
node apps/mobile/scripts/code-empty-preview/metro.config.cjs > .context/code-keyboard/android/metro.log 2>&1 &
metro_pid=$!
serial=''
cleanup() {
  if [[ -n "$serial" ]]; then
    adb -s "$serial" logcat -d > .context/code-keyboard/android/logcat.log 2>&1 || true
    adb -s "$serial" exec-out screencap -p > .context/code-keyboard/android/final.png || true
  fi
  kill "$metro_pid" 2>/dev/null || true
}
trap cleanup EXIT
for attempt in {1..60}; do
  kill -0 "$metro_pid" || { cat .context/code-keyboard/android/metro.log; exit 1; }
  if curl --fail --silent --max-time 5 http://localhost:4381/status; then break; fi
  [[ "$attempt" != 60 ]] || exit 1
  sleep 2
done
# Cold dependency crawling and compilation share the hosted runner with the
# emulator. Give preparation its own bounded budget, keeping UI deadlines intact.
curl --fail --silent --show-error --connect-timeout 5 --max-time 600 \
  'http://localhost:4381/.expo/.virtual-metro-entry.bundle?platform=android&dev=true&minify=false' \
  --output /dev/null
serial=$(adb devices | awk '/^emulator-.*device$/ {print $1; exit}')
[[ "$serial" == emulator-* ]] || exit 1
adb -s "$serial" install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb -s "$serial" reverse tcp:4381 tcp:4381
adb -s "$serial" shell settings put secure show_ime_with_hard_keyboard 1
# The plain debug build uses the Gradle-configured Metro port, not Expo's
# development-client URL handling (expo-dev-client is not installed).
adb -s "$serial" shell am start -W -n com.lucidity.app.dev/.MainActivity
python3 apps/mobile/scripts/code-empty-preview/android-check.py "$serial" .context/code-keyboard/android
