#!/usr/bin/env python3
"""Build, run and collect the isolated Android speech probe; no cloud services."""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import time

PROJECT = Path(__file__).resolve().parent
ROOT = PROJECT.parent.parent
PACKAGE = "my.lucidity.speechprobe"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True, help="Explicit adb device serial")
    parser.add_argument("--skip-build", action="store_true")
    parser.add_argument("--direct", action="store_true", help="Test the app's STT-only native adapter and installer")
    parser.add_argument("--offline", action="store_true", help="Temporarily disable emulator Wi-Fi/data; requires cached models")
    parser.add_argument("--timeout", type=int, default=1200, help="Maximum probe seconds, including download")
    parser.add_argument("--output", type=Path, default=ROOT / ".context" / f"android-speech-{datetime.now():%Y%m%d-%H%M%S}")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)

    def adb(*command, check=True):
        return subprocess.run(["adb", "-s", args.serial, *command], capture_output=True, check=check, timeout=120)

    if adb("shell", "getprop", "sys.boot_completed").stdout.strip() != b"1":
        parser.error("Boot the Android device/emulator first.")
    if args.offline and adb("shell", "getprop", "ro.kernel.qemu").stdout.strip() != b"1":
        parser.error("--offline changes emulator radios only; use airplane mode manually on a phone.")

    if not args.skip_build:
        env = os.environ.copy()
        if not env.get("JAVA_HOME"):
            mac_java = Path("/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home")
            if mac_java.exists():
                env["JAVA_HOME"] = str(mac_java)
        if not env.get("ANDROID_HOME") and (Path.home() / "Library/Android/sdk").exists():
            env["ANDROID_HOME"] = str(Path.home() / "Library/Android/sdk")
        subprocess.run([str(PROJECT / "gradlew"), "-p", str(PROJECT), ":app:assembleDebug", "--console=plain"], env=env, check=True)

    apk = PROJECT / "app/build/outputs/apk/debug/app-debug.apk"
    adb("install", "-r", str(apk))
    adb("shell", "am", "force-stop", PACKAGE)
    # Remove this probe's old results so a crash can never look like a prior PASS.
    adb("shell", "run-as", PACKAGE, "rm", "-f", "files/report.json", "files/kokoro-1.wav", "files/kokoro-2.wav")
    radios = {}
    report = None
    try:
        if args.offline:
            for radio, setting in (("wifi", "wifi_on"), ("data", "mobile_data")):
                previous = adb("shell", "settings", "get", "global", setting).stdout.strip()
                if previous not in (b"0", b"1"):
                    raise RuntimeError(f"Cannot restore unknown {setting} state: {previous!r}")
                radios[radio] = previous == b"1"
                adb("shell", "svc", radio, "disable")
            time.sleep(3)
            network = adb("shell", "dumpsys", "connectivity").stdout
            (output / "connectivity-offline.txt").write_bytes(network)

        adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.ProbeActivity", "--ez", "run", "true", "--ez", "direct", str(args.direct).lower())
        deadline = time.monotonic() + args.timeout
        last = None
        while time.monotonic() < deadline:
            raw = adb("exec-out", "run-as", PACKAGE, "cat", "files/report.json", check=False)
            try:
                current = json.loads(raw.stdout) if raw.returncode == 0 else None
            except json.JSONDecodeError:
                current = None  # May have read during a report write.
            if current:
                report = current
                summary = (report["status"], len(report["checks"]))
                if summary != last:
                    print(f"Probe: {summary[0]}, {summary[1]} completed checks", flush=True)
                    last = summary
                if report["status"] != "running":
                    break
            if not adb("shell", "pidof", PACKAGE, check=False).stdout.strip():
                raise RuntimeError("Probe process exited before completion; inspect logcat.txt")
            time.sleep(5)
        else:
            raise TimeoutError(f"Probe did not complete in {args.timeout} seconds")
    finally:
        for radio, enabled in radios.items():
            adb("shell", "svc", radio, "enable" if enabled else "disable")
        if report:
            (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        for filename in ("kokoro-1.wav", "kokoro-2.wav"):
            result = adb("exec-out", "run-as", PACKAGE, "cat", f"files/{filename}", check=False)
            if result.returncode == 0:
                (output / filename).write_bytes(result.stdout)
        logs = adb("logcat", "-d", "-s", "LuciditySpeechProbe:*", "Speech:*", "AndroidRuntime:E", "libc:F", "DEBUG:F", check=False)
        (output / "logcat.txt").write_bytes(logs.stdout)
        screenshot = adb("exec-out", "screencap", "-p", check=False)
        if screenshot.returncode == 0:
            (output / "screenshot.png").write_bytes(screenshot.stdout)
        print(f"Artifacts: {output}", flush=True)

    if not report or report["status"] != "passed":
        print((report or {}).get("error", "Probe did not pass"), file=sys.stderr)
        return 1
    print("PASS: all requested speech checks", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
