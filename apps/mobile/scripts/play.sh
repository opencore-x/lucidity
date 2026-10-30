#!/usr/bin/env bash
# Build a signed Release Android App Bundle for the Play Store. Runs entirely on this Mac with
# the gradle wrapper; no EAS.
#
#   pnpm android:release                # prebuild + bundleRelease, prints the .aab path
#   pnpm android:release --apk          # also assemble a universal .apk, which is the only one
#                                       # of the two you can actually sideload onto a phone
#   pnpm android:release --no-prebuild  # reuse android/ as it stands, go straight to gradle
#
# This local build script has no --upload option. The company pilot uses EAS production AABs
# and Google Play internal testing; see docs/play-internal-testing.md for the current owner and
# tester workflow. EAS Submit can upload once the Play app and service account are configured.
#
# Signing: the `release` config in android/app/build.gradle comes from
# plugins/withAndroidRelease.js and reads LUCIDITY_UPLOAD_* out of ~/.gradle/gradle.properties.
# With those unset it falls back to the debug keystore so this script still produces something
# installable, and both the gradle build and the check at the end of this script say so. The
# check reads the certificate out of the finished artifact rather than trusting the config that
# made it, because a release build wearing the debug key is the kind of thing that reaches a
# store listing.
#
# That signing config and the arm64-v8a ABI pin have to live in a config plugin rather than in
# android/app/build.gradle, because /android/ is gitignored: a hand edit there is untracked and
# the next prebuild resets it. The ABI pin was hand-written and did get reset that way, silently,
# while this script was being written.
set -euo pipefail
cd "$(dirname "$0")/.."

# Signed release builds must come from the approved main source.
node ../../scripts/prerelease/verify.mjs mobile

APK=0
PREBUILD_STEP=1
for arg in "$@"; do
  case "$arg" in
    --apk) APK=1 ;;
    --no-prebuild) PREBUILD_STEP=0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

export APP_ENV=production
export LUCIDITY_UPDATE_CHANNEL="${LUCIDITY_UPDATE_CHANNEL:-beta}"
export LUCIDITY_ICLOUD_VAULT=0
export CI=1
BUILD_DIR=android/build
LOG="$BUILD_DIR/play.log"
OUT_DIR=android/app/build/outputs
AAB="$OUT_DIR/bundle/release/app-release.aab"
APK_PATH="$OUT_DIR/apk/release/app-release.apk"
mkdir -p "$BUILD_DIR"
: > "$LOG"

# Release is a second full set of native libraries alongside debug, and Skia, Reanimated and
# executorch each compile their own. That has exhausted this disk twice. Bail before gradle does,
# because gradle dying mid-link leaves a half-written build directory that then has to be cleaned
# by hand before anything will build again.
FREE_GB=$(df -g . | awk 'NR==2 {print $4}')
if [ "${FREE_GB:-0}" -lt 8 ]; then
  echo "[play] only ${FREE_GB}GB free, need 8GB. Clear ~/Library/Developer/Xcode/DerivedData," >&2
  echo "[play] android/app/build or android/app/.cxx and re-run." >&2
  exit 1
fi

run_gradle() {
  # Unlike the iOS script this keeps gradle's output on screen as well as in the log. The
  # debug-keystore warning is printed by the build itself, and a warning that only lands in a log
  # file is a warning nobody reads.
  if ! ( cd android && ./gradlew "$@" ) 2>&1 | tee -a "$LOG"; then
    echo "[play] gradle failed; full log at $LOG" >&2
    exit 1
  fi
}

if [ "$PREBUILD_STEP" = 1 ]; then
  # --no-clean is load-bearing, and it is the one place this script deliberately does NOT match
  # scripts/testflight.sh. @expo/cli 57 flipped the default: `clean: !args['--no-clean']` in
  # build/src/prebuild/index.js, so a bare `expo prebuild` now DELETES android/ and regenerates
  # it, where it used to reuse the directory. That takes android/app/build with it, which is a
  # ~1.5GB native build cache, so every release would be a from-scratch compile of Skia,
  # Reanimated and executorch on a machine that has twice run out of disk doing exactly that. It
  # also pulls the rug out from under anyone running the emulator off the same directory.
  # Verified three times while writing this script, each run printing "Clearing android".
  # Everything this build needs from prebuild is applied by the mods either way.
  echo "[play] syncing android/ from app.config.ts (versionCode, signing config, ABI pin, icons)"
  npx expo prebuild --platform android --no-clean >>"$LOG" 2>&1 || { tail -n 40 "$LOG" >&2; exit 1; }
fi

VERSION=$(sed -n 's/.*versionName "\(.*\)".*/\1/p' android/app/build.gradle | head -1)
CODE=$(sed -n 's/.*versionCode \([0-9][0-9]*\).*/\1/p' android/app/build.gradle | head -1)
echo "[play] bundling Lucidity $VERSION ($CODE), APP_ENV=$APP_ENV"

rm -f "$AAB"
run_gradle :app:bundleRelease
[ -f "$AAB" ] || { echo "[play] gradle succeeded but $AAB is missing" >&2; exit 1; }

if [ "$APK" = 1 ]; then
  rm -f "$APK_PATH"
  run_gradle :app:assembleRelease
  [ -f "$APK_PATH" ] || { echo "[play] gradle succeeded but $APK_PATH is missing" >&2; exit 1; }
fi

# An .aab is jar-signed, so keytool can read its signer straight out of the file. This is an
# assertion about the artifact rather than about the config, which is the only version of this
# check worth having.
CERT=$(keytool -printcert -jarfile "$AAB" 2>/dev/null || true)
SIGNER=$(printf '%s\n' "$CERT" | sed -n 's/^[[:space:]]*Owner: //p' | head -1)
SHA256=$(printf '%s\n' "$CERT" | sed -n 's/^[[:space:]]*SHA256: //p' | head -1)

echo ""
echo "[play] $AAB ($VERSION build $CODE)"
[ "$APK" = 1 ] && echo "[play] $APK_PATH (sideload this one; an .aab does not install on a phone)"

if [ -z "$SIGNER" ]; then
  echo "[play] could not read a certificate out of the bundle; it may be unsigned" >&2
  exit 1
elif printf '%s' "$SIGNER" | grep -q 'CN=Android Debug'; then
  echo "" >&2
  echo "  ==========================================================================" >&2
  echo "  WARNING: this bundle is signed with the DEBUG keystore." >&2
  echo "" >&2
  echo "    Owner: $SIGNER" >&2
  echo "" >&2
  echo "  Play will reject it. Anyone who sideloads the matching .apk cannot later" >&2
  echo "  upgrade to a properly signed build without uninstalling first, losing" >&2
  echo "  their data with it. Use the existing upload key and set the four" >&2
  echo "  LUCIDITY_UPLOAD_* properties in ~/.gradle/gradle.properties, then re-run." >&2
  echo "  MANUAL STEPS at the bottom of $0 has the commands." >&2
  echo "  ==========================================================================" >&2
  echo "" >&2
else
  echo "[play] signed by: $SIGNER"
  echo "[play] SHA-256:   $SHA256"
fi

# ============================================================================================
# MANUAL STEPS
#
# The maintained Play owner, submission, and tester instructions are in
# docs/play-internal-testing.md at the repository root. For the company pilot prefer:
#
#   eas build --platform android --profile production
#
# EAS already holds the Android signing keystore and auto-increments the remote version code.
# Do not create a replacement upload key for an existing app. If a local build is necessary,
# retrieve the existing keystore securely through EAS Credentials and configure these properties
# in ~/.gradle/gradle.properties (never in source control):
#
#   LUCIDITY_UPLOAD_STORE_FILE=<absolute path to existing keystore>
#   LUCIDITY_UPLOAD_STORE_PASSWORD=<existing store password>
#   LUCIDITY_UPLOAD_KEY_ALIAS=<existing alias>
#   LUCIDITY_UPLOAD_KEY_PASSWORD=<existing key password>
#
# Restrict the properties file and keystore to their owner. This local script takes its version
# code from app.config.ts, so check the highest code in both EAS and Play before selecting
# ANDROID_VERSION_CODE=<next unused code> pnpm android:release. The local git commit count is
# not coordinated with EAS remote version management.
#
# Upload the verified signed AAB to the internal testing track using Play Console or EAS Submit
# with the configured Google service account. Verify release availability and the real tester
# opt-in page before inviting anyone. APK sharing is not the company onboarding route.
# ============================================================================================
