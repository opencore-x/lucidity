#!/usr/bin/env bash
# Archive a Release build of the iOS app, sign it for App Store Connect and, with --upload, send
# it to TestFlight. Runs entirely on this Mac with Xcode; no EAS.
#
#   pnpm ios:testflight                 # archive + export an .ipa to ios/build/export (no upload)
#   pnpm ios:testflight --upload        # same, then upload to App Store Connect
#   pnpm ios:testflight --no-archive    # reuse ios/build/Lucidity.xcarchive, only export/upload
#
# Upload auth: with ASC_KEY_ID and ASC_ISSUER_ID set (key at
# ~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8) the upload is headless. Without them
# xcodebuild uses the Apple ID signed into Xcode, which can prompt for 2FA.
#
# The archive itself is signed with the Apple Development identity; the export re-signs with the
# distribution certificate, which must be in the keychain: the API key can't create one, and cloud
# signing is refused ("Cloud signing permission error"). The Mac mini has EAS's certificate in its
# login keychain since 2026-09-26; see the CLAUDE.md gotcha for a Mac that doesn't.
set -euo pipefail
cd "$(dirname "$0")/.."

# Signed release builds must come from the approved main source.
node ../../scripts/prerelease/verify.mjs mobile

UPLOAD=0
ARCHIVE_STEP=1
for arg in "$@"; do
  case "$arg" in
    --upload) UPLOAD=1 ;;
    --no-archive) ARCHIVE_STEP=0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

export APP_ENV=production
export LUCIDITY_UPDATE_CHANNEL="${LUCIDITY_UPDATE_CHANNEL:-beta}"
export LUCIDITY_ICLOUD_VAULT=1
export CI=1
TEAM_ID=H4JB3X394X
BUILD_DIR=ios/build
ARCHIVE="$BUILD_DIR/Lucidity.xcarchive"
EXPORT_DIR="$BUILD_DIR/export"
LOG="$BUILD_DIR/testflight.log"
mkdir -p "$BUILD_DIR"
[ "$ARCHIVE_STEP" = 1 ] && : > "$LOG"

run_xcodebuild() {
  # xcodebuild prints tens of thousands of lines; keep them in the log and show only what matters.
  if ! xcodebuild "$@" >>"$LOG" 2>&1; then
    echo "xcodebuild failed; last 40 lines of $LOG:" >&2
    tail -n 40 "$LOG" >&2
    exit 1
  fi
}

if [ "$ARCHIVE_STEP" = 1 ]; then
  echo "[testflight] syncing ios/ from app.config.ts (build number, team, entitlements)"
  # `--no-clean` is load-bearing. `expo prebuild` DELETES and regenerates the native directory
  # by default in SDK 57 (`@expo/cli` has `clean: !args['--no-clean']`), where it used to reuse
  # it. So every archive was throwing away ios/ and its Pods and paying a full pod install, and
  # worse, it would wipe the hand-placed `React.xcframework` artifacts that CLAUDE.md's recovery
  # procedure has you put under ios/Pods. Pass `--clean` deliberately if you actually want that.
  npx expo prebuild --platform ios --no-clean >>"$LOG" 2>&1 || { tail -n 40 "$LOG" >&2; exit 1; }

  VERSION=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' ios/Lucidity/Info.plist)
  BUILD=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' ios/Lucidity/Info.plist)
  echo "[testflight] archiving Lucidity $VERSION ($BUILD), APP_ENV=$APP_ENV"

  rm -rf "$ARCHIVE"
  run_xcodebuild archive \
    -workspace ios/Lucidity.xcworkspace \
    -scheme Lucidity \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -archivePath "$ARCHIVE" \
    -allowProvisioningUpdates
else
  [ -d "$ARCHIVE" ] || { echo "--no-archive but $ARCHIVE does not exist" >&2; exit 1; }
fi
APP_PLIST="$ARCHIVE/Products/Applications/Lucidity.app/Info.plist"
VERSION=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP_PLIST")
BUILD=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$APP_PLIST")

DESTINATION=export
[ "$UPLOAD" = 1 ] && DESTINATION=upload
cat > "$BUILD_DIR/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DESTINATION</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

# macOS ships bash 3.2, where an empty array is "unbound" under set -u, hence the ${AUTH[@]+...}
# expansion below instead of a plain "${AUTH[@]}".
AUTH=()
if [ -n "${ASC_KEY_ID:-}" ]; then
  : "${ASC_ISSUER_ID:?ASC_ISSUER_ID is required alongside ASC_KEY_ID}"
  AUTH=(
    -authenticationKeyPath "$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8"
    -authenticationKeyID "$ASC_KEY_ID"
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
  )
fi

echo "[testflight] exporting for App Store Connect (destination: $DESTINATION)"
rm -rf "$EXPORT_DIR"
run_xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist "$BUILD_DIR/ExportOptions.plist" \
  -exportPath "$EXPORT_DIR" \
  -allowProvisioningUpdates \
  ${AUTH[@]+"${AUTH[@]}"}

if [ "$UPLOAD" = 1 ]; then
  echo "[testflight] uploaded Lucidity $VERSION ($BUILD); it shows up in App Store Connect > TestFlight after processing"
else
  echo "[testflight] exported $EXPORT_DIR/Lucidity.ipa ($VERSION build $BUILD); re-run with --upload to send it"
fi
