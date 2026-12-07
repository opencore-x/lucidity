#!/bin/bash
# Renders CardMock.swift in a throwaway iPhone 14 Pro simulator. Needs an Apple silicon Mac.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
build="$root/.context/card-mock"
fonts="$(ls -d "$root"/node_modules/.pnpm/@expo-google-fonts+dm-sans@*/node_modules/@expo-google-fonts/dm-sans | head -1)"
app="$build/CardMock.app"
rm -rf "$app" && mkdir -p "$app"
cp "$fonts/400Regular/DMSans_400Regular.ttf" "$fonts/500Medium/DMSans_500Medium.ttf" \
  "$fonts/600SemiBold/DMSans_600SemiBold.ttf" "$fonts/700Bold/DMSans_700Bold.ttf" "$app/"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.lucidity.cardmock</string>
<key>CFBundleExecutable</key><string>CardMock</string>
<key>CFBundleName</key><string>CardMock</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>UILaunchScreen</key><dict/>
<key>UIAppFonts</key><array>
<string>DMSans_400Regular.ttf</string><string>DMSans_500Medium.ttf</string>
<string>DMSans_600SemiBold.ttf</string><string>DMSans_700Bold.ttf</string>
</array>
</dict></plist>
PLIST
xcrun --sdk iphonesimulator swiftc -parse-as-library -target arm64-apple-ios26.0-simulator \
  "$here/CardMock.swift" -o "$app/CardMock"
codesign -s - --force "$app"

device="$(xcrun simctl create 'Card Mock' com.apple.CoreSimulator.SimDeviceType.iPhone-14-Pro com.apple.CoreSimulator.SimRuntime.iOS-26-5)"
trap 'xcrun simctl shutdown "$device" 2>/dev/null; xcrun simctl delete "$device"' EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" >/dev/null
# Without these a fresh simulator covers the keyboard with its swipe-typing introduction.
xcrun simctl spawn "$device" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl spawn "$device" defaults write com.apple.Preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100
xcrun simctl install "$device" "$app"
names=(entry question asking answers task back)
for number in 1 2 3 4 5 6; do
  xcrun simctl terminate "$device" com.lucidity.cardmock 2>/dev/null || true
  xcrun simctl launch "$device" com.lucidity.cardmock -screen "$number" >/dev/null
  perl -e 'select(undef,undef,undef,4)'
  xcrun simctl io "$device" screenshot "$build/$number-${names[$((number - 1))]}.png" >/dev/null
done
ls "$build"/*.png
