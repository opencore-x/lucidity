"""Check Code tips and actual Send with the software keyboard on a disposable emulator."""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

serial = sys.argv[1]
assert serial.startswith('emulator-'), 'Use a disposable emulator, not a physical phone.'
adb = [os.environ.get('ADB', 'adb'), '-s', serial]
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)


def run(*args):
    return subprocess.check_output(adb + list(args), timeout=30)


def tree():
    for _ in range(3):
        result = run('shell', 'uiautomator', 'dump', '/sdcard/code-keyboard-check.xml')
        if b'dumped to:' in result:
            return ET.fromstring(run('exec-out', 'cat', '/sdcard/code-keyboard-check.xml'))
    raise AssertionError('Android did not return a fresh accessibility tree.')


def find(label, root):
    return next((n for n in root.iter('node') if label.casefold() in
                 (n.get('text', '').casefold(), n.get('content-desc', '').casefold())), None)


def wait(label, present=True, seconds=30, dismiss_system_startup=False):
    deadline = time.monotonic() + seconds
    dismissed = set()
    while time.monotonic() < deadline:
        root = tree()
        # Handle each known cold-boot system dialog once. Application errors
        # remain visible and must fail the preview assertion.
        handled = False
        if dismiss_system_startup:
            for title, action in [("Pixel Launcher isn't responding", 'Close app'),
                                  ("System UI isn't responding", 'Wait')]:
                if title in dismissed or find(title, root) is None:
                    continue
                button = find(action, root)
                if button is not None and button.get('package') == 'android':
                    (out / f'system-startup-{len(dismissed)}.xml').write_bytes(ET.tostring(root))
                    touch(button)
                    dismissed.add(title)
                    handled = True
                    break
        if handled:
            continue
        node = find(label, root)
        if (node is not None) == present:
            return node
    (out / 'failure.xml').write_bytes(ET.tostring(root))
    raise AssertionError(f'{label}: expected present={present}')


def bounds(node):
    return tuple(map(int, re.findall(r'\d+', node.get('bounds', ''))))


def touch(node):
    a, b, c, d = bounds(node)
    assert c > a and d > b, 'Cannot tap a clipped control.'
    run('shell', 'input', 'tap', str((a + c) // 2), str((b + d) // 2))


def tap(label):
    touch(wait(label))


def shot(name):
    (out / (name + '.png')).write_bytes(run('exec-out', 'screencap', '-p'))


def back():
    run('shell', 'input', 'keyevent', '4')


def wait_for_submission(text, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        root = tree()
        fields = [n for n in root.iter('node') if n.get('class') == 'android.widget.EditText']
        submitted = any(n.get('text') == text and n.get('class') != 'android.widget.EditText'
                        for n in root.iter('node'))
        # Android may expose the placeholder as an empty editor's text.
        if submitted and fields and all(n.get('text') != text for n in fields):
            return
    (out / 'failure.xml').write_bytes(ET.tostring(root))
    raise AssertionError('Send did not add the transcript message and clear the draft.')


wait('Empty chat preview', seconds=90, dismiss_system_startup=True)
for appearance in ['first', 'second']:
    for state in ['Main', 'Worktree']:
        tip = ('Try a worktree for independent work' if state == 'Main'
               else 'Ask Lucid to review your changes')
        for length in ['short', 'long']:
            tap(state)
            wait(tip)
            field = next(n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText')
            touch(field)
            # Wait for keyboard focus to settle before sending native key events.
            wait(tip, present=False)
            text = f'{state} {appearance} {length}'
            if length == 'long':
                text += ' Keep Send visible above the keyboard while writing a long draft.' * 6
            # adb injects each word's key events in a burst. Pace individual characters
            # so the controlled input can acknowledge each edit on a cold emulator.
            for character in text:
                run('shell', 'input', 'text', '%s' if character == ' ' else character)
                time.sleep(0.1)
            wait(text)
            wait(tip, present=False)
            # Back dismisses the software keyboard before navigating away. The empty-state
            # tip must return even though the draft is still present.
            back()
            wait(tip)
            field = next(n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText')
            assert field.get('text') == text, 'Keyboard dismissal changed the draft.'
            touch(field)
            wait(tip, present=False)
            send = wait('Send message')
            assert send.get('enabled') == 'true', 'Send must be enabled for the draft.'
            shot(f'{state}-{appearance}-{length}-keyboard')
            touch(send)
            # The synthetic production onSubmit handler adds a transcript message. Require
            # that message and the cleared editor, not just an accessible Send control.
            wait_for_submission(text)
            back()
            if find('Empty chat preview', tree()) is None:
                back()
            wait('Empty chat preview')
            print(f'Passed {state} / {appearance} / {length}', flush=True)
    tap('Appearance')
print('Android Code tips, draft retention and eight keyboard sends passed.', flush=True)
