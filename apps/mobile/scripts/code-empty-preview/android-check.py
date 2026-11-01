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


def wait(label, present=True, seconds=30, dismiss_launcher=False):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        root = tree()
        # A cold emulator can show a launcher ANR over the launched client.
        # Dismiss only this system dialog; application crashes must still fail.
        if dismiss_launcher and find("Pixel Launcher isn't responding", root) is not None:
            close = find('Close app', root)
            if close is not None and close.get('package') == 'android':
                (out / 'launcher-anr.xml').write_bytes(ET.tostring(root))
                touch(close)
                dismiss_launcher = False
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


wait('Empty chat preview', seconds=90, dismiss_launcher=True)
for appearance in ['first', 'second']:
    for state in ['Main', 'Worktree']:
        tip = ('Try a worktree for independent work' if state == 'Main'
               else 'Ask Lucid to review your changes')
        for length in ['short', 'long']:
            tap(state)
            wait(tip)
            field = next(n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText')
            touch(field)
            text = f'{state} {appearance} {length}'
            if length == 'long':
                text += ' Keep Send visible above the keyboard while writing a long draft.' * 6
            # Give the controlled native input time between words; injecting a whole long
            # string at once can drop keystrokes on a cold emulator. Verify it before blur.
            for index, word in enumerate(text.split(' ')):
                run('shell', 'input', 'text', ('%s' if index else '') + word)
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
            wait(text)
            fields = [n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText']
            assert all(n.get('text') != text for n in fields), 'Send did not clear the draft.'
            back()
            if find('Empty chat preview', tree()) is None:
                back()
            wait('Empty chat preview')
            print(f'Passed {state} / {appearance} / {length}', flush=True)
    tap('Appearance')
print('Android Code tips, draft retention and eight keyboard sends passed.', flush=True)
