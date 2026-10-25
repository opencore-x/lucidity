#!/bin/bash
set -euo pipefail
repo_root="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$repo_root"
simulator_udid="${1:?Pass a booted simulator UDID}"
probe_dir="$repo_root/.context/composer-keyboard"
mkdir -p "$probe_dir/KeyboardProbe.app"
"${PYTHON:-python3}" - "$probe_dir" <<'PYTHON'
import plistlib, sys
from pathlib import Path
Path(sys.argv[1], 'KeyboardProbe.app/Info.plist').write_bytes(plistlib.dumps({
 'CFBundleIdentifier':'my.lucidity.keyboard-probe','CFBundleName':'KeyboardProbe',
 'CFBundleExecutable':'KeyboardProbe','CFBundleVersion':'1','CFBundleShortVersionString':'1.0',
 'CFBundlePackageType':'APPL','MinimumOSVersion':'17.0','UIDeviceFamily':[1,2],
 'UILaunchScreen':{},'UIApplicationSceneManifest':{'UIApplicationSupportsMultipleScenes':False},
}))
PYTHON
xcrun swiftc -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
 -target arm64-apple-ios17.0-simulator -module-cache-path "$probe_dir/ModuleCache" -parse-as-library \
 apps/mobile/modules/composer-keyboard/ios/ComposerKeyboardModifier.swift \
 apps/mobile/scripts/composer-keyboard-preview/Probe.swift -o "$probe_dir/KeyboardProbe.app/KeyboardProbe"
codesign --force --sign - "$probe_dir/KeyboardProbe.app"
xcrun simctl terminate "$simulator_udid" my.lucidity.keyboard-probe 2>/dev/null || true
xcrun simctl install "$simulator_udid" "$probe_dir/KeyboardProbe.app"
xcrun simctl launch "$simulator_udid" my.lucidity.keyboard-probe
"${IDB:-idb}" connect "$simulator_udid"
"${PYTHON:-python3}" apps/mobile/scripts/composer-keyboard-preview/verify.py "$simulator_udid"
