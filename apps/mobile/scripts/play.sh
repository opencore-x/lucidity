#!/usr/bin/env bash
# Build a signed Release Android App Bundle for the Play Store. Runs entirely on this Mac with
# the gradle wrapper; no EAS.
#
#   pnpm android:release                # prebuild + bundleRelease, prints the .aab path
#   pnpm android:release --apk          # also assemble a universal .apk, which is the only one
#                                       # of the two you can actually sideload onto a phone
#   pnpm android:release --no-prebuild  # reuse android/ as it stands, go straight to gradle
#
# There is deliberately no --upload, unlike scripts/testflight.sh. No Play Console app exists yet
# and there is no service account to authenticate one, so the first .aab has to be uploaded by
# hand. MANUAL STEPS at the bottom of this file says exactly how, including generating the key.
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
  echo "  their data with it. Generate an upload key and set the four" >&2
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
# None of this is automatable from here: two of the three steps need a browser and a payment,
# and the first one produces a secret that must not pass through a script's argv.
#
# ---------------------------------------------------------------------------------------------
# 1. Generate the upload key. Once, ever.
#
#      mkdir -p ~/.keystores
#      keytool -genkeypair -v \
#        -keystore ~/.keystores/lucidity-upload.jks \
#        -storetype PKCS12 \
#        -alias lucidity-upload \
#        -keyalg RSA -keysize 4096 -validity 10000 \
#        -dname "CN=Lucidity, O=OpenCore, C=IN"
#
#    keytool prompts for the password twice. PKCS12 uses one password for the store and the key,
#    so use the same string for both LUCIDITY_UPLOAD_STORE_PASSWORD and
#    LUCIDITY_UPLOAD_KEY_PASSWORD below. -validity 10000 is about 27 years; Play requires a key
#    valid past 22 Oct 2033, so anything much shorter gets rejected at upload with a message
#    about the certificate expiry rather than about the validity flag.
#
#    Then, in ~/.gradle/gradle.properties (create it if absent, it is not the repo's
#    android/gradle.properties and must never become it):
#
#      LUCIDITY_UPLOAD_STORE_FILE=/Users/<you>/.keystores/lucidity-upload.jks
#      LUCIDITY_UPLOAD_STORE_PASSWORD=<the password>
#      LUCIDITY_UPLOAD_KEY_ALIAS=lucidity-upload
#      LUCIDITY_UPLOAD_KEY_PASSWORD=<the same password>
#
#      chmod 600 ~/.gradle/gradle.properties
#
#    Back up the .jks somewhere off this machine. Losing it is recoverable (Play holds the app
#    signing key and support can reset an upload key) but it is a support ticket and a wait,
#    which is not what you want on the day you need to ship a fix.
#
# ---------------------------------------------------------------------------------------------
# 2. Create the Play Console app. Once, ever.
#
#    a. play.google.com/console, register as a developer. There is a one-time $25 fee and an
#       identity verification step that can take days, so start it before you need it.
#    b. "Create app": app name, default language, type App, Free. The app name does not have to
#       be globally unique (the App Store name is "Lucidity.my" only because "Lucidity" was
#       taken there); the package name does. Ours is com.lucidity.app and it is fixed by
#       app.config.ts, so if Play says it is taken that is a real problem, not a naming
#       preference.
#    c. Leave Play App Signing on. It is the default for new apps and means Google holds the app
#       signing key while the key from step 1 is only the upload key.
#    d. Fill in the declarations that gate a release even on a test track: privacy policy URL,
#       app access (Lucidity needs a sign-in, so provide test credentials or Google cannot get
#       past the auth landing), ads, content rating questionnaire, target audience, data safety.
#       The data safety form is the long one, and it must match what the app actually sends:
#       account data to our API, and note the microphone. Speech is transcribed on-device by
#       Parakeet, so no audio leaves the phone, but "collects audio" and "processes on device"
#       are separate answers on that form and getting it wrong is a policy violation.
#
# ---------------------------------------------------------------------------------------------
# 3. Upload the first bundle.
#
#    Testing > Internal testing > Create new release, drag in
#    android/app/build/outputs/bundle/release/app-release.aab, write release notes, Save,
#    Review release, Start rollout to internal testing.
#
#    Internal testing does not go through review, so it is live in minutes. Add testers under the
#    same screen as an email list, then send them the opt-in link. A tester has to accept the
#    invitation on that link before Play will show them the app at all, which is the usual reason
#    a new tester says they cannot find it.
#
#    After that first upload Play knows our versionCode, and every later one must be higher.
#    app.config.ts derives it from `git rev-list --count HEAD` so it moves on its own; if you
#    ever need to re-upload the same commit, ANDROID_VERSION_CODE=<n> pnpm android:release.
# ============================================================================================
