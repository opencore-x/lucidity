#!/bin/bash
set -euo pipefail
# Uses only synthetic media and a separate application container.
root="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="${VIDEO_PROBE_OUTPUT:-/tmp/lucidity-video-probe}"
simulator="${VIDEO_SIMULATOR_UDID:?Set VIDEO_SIMULATOR_UDID to a booted test simulator}"
mkdir -p "$out/VideoProbe.app"
ffmpeg -v error -y -f lavfi -i color=c=blue:s=3840x2160:r=60:d=2 -f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest "$out/VideoProbe.app/large.mp4"
ffmpeg -v error -y -f lavfi -i color=c=red:s=1280x720:r=24:d=2 -c:v libx264 -preset ultrafast -pix_fmt yuv420p "$out/VideoProbe.app/small.mp4"
ffmpeg -v error -y -display_rotation 90 -i "$out/VideoProbe.app/small.mp4" -c copy "$out/VideoProbe.app/portrait.mp4"
cat > "$out/VideoProbe.app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>my.lucidity.video-probe</string><key>CFBundleExecutable</key><string>VideoProbe</string><key>CFBundleName</key><string>VideoProbe</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1.0</string><key>MinimumOSVersion</key><string>17.0</string><key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array><key>UILaunchScreen</key><dict/></dict></plist>
PLIST
sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
xcrun --sdk iphonesimulator swiftc -parse-as-library -target arm64-apple-ios17.0-simulator -sdk "$sdk" -module-cache-path "$out/swift-cache" "$root/apps/mobile/modules/video-attachments/ios/VideoPreparation.swift" "$root/apps/mobile/scripts/video-preview/Probe.swift" -o "$out/VideoProbe.app/VideoProbe"
xcrun simctl uninstall "$simulator" my.lucidity.video-probe 2>/dev/null || true
xcrun simctl install "$simulator" "$out/VideoProbe.app"
xcrun simctl launch "$simulator" my.lucidity.video-probe
container="$(xcrun simctl get_app_container "$simulator" my.lucidity.video-probe data)"
for attempt in $(seq 1 60); do
  if [ -f "$container/Documents/results.json" ]; then break; fi
  sleep 1
done
cp "$container/Documents/results.json" "$out/results.json"
python3 - "$out/results.json" <<'PY'
import json, sys
rows = {row['name']: row for row in json.load(open(sys.argv[1]))}
for name, expected in [('large', (1920,1080,30,True)), ('small', (1280,720,24,False)), ('portrait', (720,1280,24,False))]:
    row = rows[name]
    assert 'error' not in row, row
    actual = tuple(row[key] for key in ['width','height','fps','audio'])
    assert actual == expected, (name, actual, expected)
    print(name, actual, 'PASS')
PY
