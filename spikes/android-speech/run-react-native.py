#!/usr/bin/env python3
"""Serve the app's manually triggered voice checks in its real development APK.
Temporarily switches only the Expo entry; restores package.json when stopped.
"""
import json
import os
from pathlib import Path
import subprocess

mobile = Path(__file__).resolve().parents[2] / 'apps/mobile'
manifest = mobile / 'package.json'
original = manifest.read_text()
package = json.loads(original)
package['main'] = 'scripts/android-speech-probe.tsx'
try:
    manifest.write_text(json.dumps(package, indent=2) + '\n')
    subprocess.run(['pnpm', 'exec', 'expo', 'start', '--dev-client', '--port', '8097', '--localhost', '--max-workers', '2'],
                   cwd=mobile, env={**os.environ, 'APP_ENV': 'development', 'EXPO_NO_TELEMETRY': '1'})
finally:
    manifest.write_text(original)
