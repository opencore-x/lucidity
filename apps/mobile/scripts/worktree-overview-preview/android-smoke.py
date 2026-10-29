#!/usr/bin/env python3
"""Exercise only the synthetic overview fixture on an explicitly selected device."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--serial", required=True)
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--appearance", choices=("both", "dark", "light"), default="both")
args = parser.parse_args()
sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
adb = [str(sdk / "platform-tools/adb"), "-s", args.serial]
args.output.mkdir(parents=True, exist_ok=True)
receipt = {"serial": args.serial, "fixture": "worktree-overview-preview", "passed": []}


def command(*parts):
    return subprocess.check_output([*adb, *parts], timeout=30)


def tree():
    output = command("shell", "uiautomator", "dump", "/sdcard/lucidity-recall-test.xml")
    if b"dumped to:" not in output:
        raise RuntimeError("Android accessibility tree is not ready")
    return ET.fromstring(command("exec-out", "cat", "/sdcard/lucidity-recall-test.xml"))


def matches(root, label, contains=False):
    def equal(value):
        return label.lower() in value.lower() if contains else value.lower() == label.lower()
    nodes = [n for n in root.iter("node") if equal(n.get("content-desc", "")) or equal(n.get("text", ""))]
    return sorted(nodes, key=lambda n: (not equal(n.get("content-desc", "")), n.get("clickable") != "true"))


def find(label, contains=False, scroll=False, attempts=None):
    for attempt in range(attempts or (6 if scroll else 3)):
        try:
            nodes = matches(tree(), label, contains)
        except RuntimeError:
            time.sleep(0.5)
            continue
        if nodes:
            return nodes[0]
        if scroll:
            command("shell", "input", "swipe", str(width // 2), str(int(height * 0.79)),
                    str(width // 2), str(int(height * 0.27)), "350")
        else:
            time.sleep(0.3)
    raise AssertionError(f"Missing visible fixture control/text: {label}")


def tap(label, scroll=False):
    node = find(label, scroll=scroll)
    assert node.get("enabled") == "true", f"Disabled: {label}"
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.attrib["bounds"]))
    command("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))


def back():
    command("shell", "input", "keyevent", "KEYCODE_BACK")


def type_text(label, value):
    assert re.fullmatch(r"[A-Za-z .]+", value), "Use simple synthetic keyboard text only"
    tap(label, scroll=True)
    command("shell", "input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A")
    # Sending a whole sentence faster than the emulator handles TextInput updates
    # can drop its tail. Pace by words and verify the field before saving it.
    for chunk in re.findall(r"\S+\s*", value):
        command("shell", "input", "text", chunk.replace(" ", "%s"))
    assert find(label).get("text") == value, f"Keyboard entry did not finish: {label}"


def capture(name):
    (args.output / f"{name}.png").write_bytes(command("exec-out", "screencap", "-p"))


def passed(name):
    receipt["passed"].append(name)
    (args.output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(f"PASS {name}", flush=True)


try:
    # Refuse to exercise any installed account UI. All mutations below are React fixture state.
    find("Overview preview", attempts=20)
    width, height = map(int, re.findall(r"(\d+)x(\d+)", command("shell", "wm", "size").decode())[-1])
    receipt["screenSize"] = [width, height]
    receipt["androidVersion"] = command("shell", "getprop", "ro.build.version.release").decode().strip()
    receipt["fontScale"] = command("shell", "settings", "get", "system", "font_scale").decode().strip()
    receipt["appearance"] = args.appearance
    # The production color-scheme hook starts each fresh process in dark appearance.
    if args.appearance == "light":
        tap("Appearance")
    for appearance in (("dark", "light") if args.appearance == "both" else (args.appearance,)):
        tap("Memory controls")
        find("Prefers mornings.")
        tap("Correct memory", scroll=True)
        type_text("Memory text", "Updated preference.")
        back()  # Dismiss the keyboard before saving.
        tap("Save memory", scroll=True)
        find("Updated preference.", scroll=True)
        tap("Earlier versions", scroll=True)
        history = find("Revision 1", contains=True, scroll=True)
        assert "Prefers mornings." in history.get("text", ""), "Original memory missing from history"
        capture(f"memory-history-{appearance}")
        tap("Forget memory", scroll=True)
        tap("Cancel")
        tap("Forget memory")
        tap("Forget")
        find("No saved memories in this scope.")
        tap("Remember something")
        assert find("Save memory", scroll=True).get("enabled") == "false"
        type_text("Memory subject", "Decision evidence")
        type_text("Memory text", "Link decisions to their original messages.")
        back()
        tap("Save memory", scroll=True)
        find("Link decisions to their original messages.", scroll=True)
        capture(f"memory-created-{appearance}")
        back()
        find("Overview preview")
        passed(f"memory-{appearance}")

        tap("Recall source")
        find("Original source")
        tap("Read more", scroll=True)
        find("remaining original message", contains=True, scroll=True)
        capture(f"recall-source-{appearance}")
        tap("Read again", scroll=True)
        find("This source changed. Search again for its current revision.")
        assert not matches(tree(), "Original source")
        back()
        find("Overview preview")
        passed(f"recall-source-{appearance}")

        for state, expected in (
            ("Overview", "Replace the plus with a button that opens the worktree overview."),
            ("Missing source", "This original message is no longer available in this conversation."),
            ("Changed source", "This message changed after the summary was written."),
        ):
            tap(state)
            tap("Conversation overview")
            find("Read original messages", scroll=True)
            capture(f"overview-{state.lower().replace(' ', '-')}-{appearance}")
            tap("Read original messages", scroll=True)
            find("Original messages")
            find(expected, contains=True, scroll=True)
            capture(f"original-{state.lower().replace(' ', '-')}-{appearance}")
            back()
            if state == "Overview":
                tap("Conversation overview")
                tap("Read original decision: Keep the worktree label in the header.", scroll=True)
                find(expected, contains=True, scroll=True)
                back()
            back()
            find("Overview preview")
            passed(f"timeline-{state}-{appearance}")

        tap("Legacy")
        tap("Conversation overview")
        find("Source links will appear when this overview is updated from saved messages.", scroll=True)
        assert not matches(tree(), "Read original messages")
        tap("Close overview")
        back()
        find("Overview preview")
        passed(f"legacy-{appearance}")
        tap("Appearance")
except Exception as error:
    receipt["error"] = str(error)
    (args.output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    capture("failure")
    raise
