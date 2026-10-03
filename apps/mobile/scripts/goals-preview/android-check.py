"""Exercise the Goals fixture on an explicitly selected disposable Android emulator."""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

serial = sys.argv[1]
if not serial.startswith("emulator-"):
    raise SystemExit("Use a disposable emulator, not a physical phone.")
adb = [os.environ.get("ADB", "adb"), "-s", serial]
output = Path(sys.argv[2] if len(sys.argv) > 2 else ".context/goals")
output.mkdir(parents=True, exist_ok=True)
goal_id = "01900000-0000-7000-8000-000000000071"


def run(*args):
    return subprocess.check_output(adb + list(args), timeout=20)


def tree():
    dumped = run("shell", "uiautomator", "dump", "/sdcard/goals-check.xml")
    if b"dumped to" not in dumped:
        return ET.Element("hierarchy")
    return ET.fromstring(run("exec-out", "cat", "/sdcard/goals-check.xml"))


def find(label, root=None):
    for node in (root if root is not None else tree()).iter("node"):
        if label in (node.get("content-desc"), node.get("text"), node.get("resource-id")):
            return node
    return None


def wait(label, seconds=25):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        node = find(label)
        if node is not None:
            return node
    raise AssertionError(f"Missing Android element: {label}")


def tap(label):
    node = wait(label)
    assert node.get("enabled") == "true", label
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    assert x2 > x1 and y2 > y1, f"Clipped element: {label}"
    run("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))


def screenshot(name):
    (output / f"{name}.png").write_bytes(run("exec-out", "screencap", "-p"))


def api(path, body=None, method=None):
    request = urllib.request.Request(
        "http://127.0.0.1:3127" + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Authorization": "Bearer luc_harness_alice_000000", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def goal():
    return next(item for item in api("/api/goals")["goals"] if item["goal"]["id"] == goal_id)


def launch():
    run("shell", "am", "force-stop", "com.lucidity.app")
    run("shell", "am", "start", "-n", "com.lucidity.app/.MainActivity")


def regular():
    wait("Local goal fixture · synthetic sources", 60)
    initial = goal()["goal"]["title"]
    if find("Flip to goal progress") is not None:
        tap("Flip to goal progress")
    wait("See progress")
    screenshot("goals-android-appearance-1")
    tap("Change theme")
    wait("See progress")
    screenshot("goals-android-appearance-2")
    tap("Flip to edit goal")
    tap("goal-title")
    run("shell", "input", "text", "%sAndroid")
    draft = wait("goal-title").get("text")
    assert "Android" in draft
    screenshot("goals-android-keyboard")
    run("shell", "input", "keyevent", "KEYCODE_BACK")
    tap("Flip to goal progress")
    wait(initial)
    assert goal()["goal"]["title"] == initial, "Flipping must not save"
    tap("Flip to edit goal")
    assert wait("goal-title").get("text") == draft, "Draft must survive a flip"
    tap("Save changes")
    wait("See progress")
    assert goal()["goal"]["title"] == draft.strip()
    tap("See progress")
    wait("Discuss with Lucid")
    wait("Fix sign-in")
    screenshot("goals-android-evidence")
    tap("Context")
    wait("Remove link")
    screenshot("goals-android-context")
    api("/__preview/propose", {})
    launch()
    tap("Review action")
    wait("Approve draft")
    screenshot("goals-android-permission")
    tap("Approve draft")
    wait("Stop this draft")
    assert goal()["actions"][0]["status"] == "approved"
    tap("Stop this draft")
    wait("Declined or stopped. No further work will run for this proposal.")
    assert goal()["actions"][0]["status"] == "cancelled"
    run("shell", "input", "keyevent", "KEYCODE_BACK")
    tap("New goal")
    tap("goal-title")
    run("shell", "input", "text", "Read%ssix%sbooks%sthis%syear")
    run("shell", "input", "keyevent", "KEYCODE_BACK")
    tap("Year")
    for _ in range(6):
        button = find("Create goal")
        if button is not None:
            bounds = list(map(int, re.findall(r"\d+", button.get("bounds"))))
            if 240 < bounds[1] < bounds[3] < 2280:
                break
        run("shell", "input", "swipe", "800", "1750", "800", "700", "300")
    tap("Create goal")
    wait("Context")
    wait("Read six books this year")
    created = next(item for item in api("/api/goals")["goals"] if item["goal"]["title"] == "Read six books this year")
    assert created["goal"]["timeframe"]["precision"] == "year"
    assert "yearly" in created["goal"]["reviews"]
    screenshot("goals-android-created")
    print("PASS: appearances, edit, keyboard, flip retention, save, evidence, context, approve/cancel and yearly creation.")


def large():
    original = run("shell", "settings", "get", "system", "font_scale").decode().strip()
    try:
        for detail in api("/api/goals")["goals"]:
            value = detail["goal"]
            value["title"] = "Launch Lucidity with a clear onboarding experience and useful everyday planning this October"
            api("/api/goals/" + value["id"], value, "PUT")
        run("shell", "settings", "put", "system", "font_scale", "2.0")
        launch()
        wait("Local goal fixture · synthetic sources", 60)
        wait("See progress")
        screenshot("goals-android-large-text")
        tap("Flip to edit goal")
        wait("goal-title")
        wait("Save changes")
        screenshot("goals-android-large-editor")
        tap("Flip to goal progress")
        wait("See progress")
        print("PASS: long-title card keeps edit/save/flip/progress actions reachable at font scale 2.0.")
    finally:
        if original == "null":
            run("shell", "settings", "delete", "system", "font_scale")
        else:
            run("shell", "settings", "put", "system", "font_scale", original)


if __name__ == "__main__":
    if len(sys.argv) > 3 and sys.argv[3] == "large":
        large()
    else:
        regular()
