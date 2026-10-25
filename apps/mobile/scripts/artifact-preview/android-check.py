"""Review compact attachments using synthetic files and sample actions on an emulator."""
import os, re, subprocess, sys, time, xml.etree.ElementTree as ET
from pathlib import Path

serial = sys.argv[1]
assert serial.startswith('emulator-'), 'Use the disposable emulator, not a physical phone.'
adb = [os.environ.get('ADB', 'adb'), '-s', serial]
out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)

def run(*args):
    return subprocess.check_output(adb + list(args), timeout=30)

def tree():
    for _ in range(3):
        dumped = run('shell', 'uiautomator', 'dump', '/sdcard/artifact-check.xml')
        if b'dumped to:' in dumped:
            return ET.fromstring(run('exec-out', 'cat', '/sdcard/artifact-check.xml'))
    raise AssertionError('Android did not return a fresh accessibility tree.')

def find(label, root, partial=False):
    for node in root.iter('node'):
        labels = [node.get('text', ''), node.get('content-desc', '')]
        if any(label.casefold() in s.casefold() if partial else label.casefold() == s.casefold() for s in labels):
            bounds = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]: return node
    return None

def wait(label, seconds=20, partial=False):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        root = tree(); node = find(label, root, partial)
        if node is not None: return node
    (out/'failure.xml').write_bytes(ET.tostring(root))
    raise AssertionError('Missing: ' + label)

def touch(node):
    a, b, c, d = map(int, re.findall(r'\d+', node.get('bounds')))
    run('shell', 'input', 'tap', str((a+c)//2), str((b+d)//2))

def tap(label): touch(wait(label))
def back(): run('shell', 'input', 'keyevent', '4')
def shot(name): (out/(name+'.png')).write_bytes(run('exec-out', 'screencap', '-p'))

def home():
    for _ in range(6):
        if find('Attachment preview', tree()) is not None: return
        back()
    raise AssertionError('Could not return to attachments menu')
wait('Use sample file actions', seconds=90); tap('Use sample file actions')
original = run('shell', 'settings', 'get', 'system', 'font_scale').decode().strip()
try:
    for scale in ['1.0', '1.4']:
        run('shell', 'settings', 'put', 'system', 'font_scale', scale)
        for appearance in ['first', 'second']:
            tap('Compact attachments'); wait('Open chat-status-waiting-dark.png')
            shot('attachments-'+scale+'-'+appearance)
            print('Captured compact attachments', scale, appearance, flush=True)
            tap('Attachment actions: chat-status-waiting-dark.png'); tap('Show details')
            wait('Native iPhone preview with sample data.', partial=True)
            shot('attachment-details-'+scale+'-'+appearance)
            print('Expanded details passed', scale, appearance, flush=True)
            home(); tap('Appearance')
    run('shell', 'settings', 'put', 'system', 'font_scale', '1.0')
    tap('Compact attachments'); tap('Open chat-status-waiting-dark.png')
    wait('Sample action received.', partial=True); tap('OK')
    tap('Attachment actions: chat-status-waiting-dark.png'); tap('Share')
    wait('Share chat-status-waiting-dark.png'); tap('OK')
    tap('Attachment actions: chat-status-waiting-dark.png'); tap('Show in Notes')
    wait('Renamed.png', partial=True); tap('OK'); home()
    tap('Waiting'); wait('Attachment unavailable: Pending screenshot.png'); shot('attachment-waiting')
    tap('Attachment unavailable: Pending screenshot.png'); wait('Attachment unavailable')
    tap('Try again'); wait('Attachment unavailable: Pending screenshot.png'); home()
    tap('Long filename'); wait('Project settings', partial=True); shot('attachment-long-name'); home()
    print('Compact attachment layouts, details, sample actions and retry passed.', flush=True)
finally:
    run('shell', 'settings', 'put', 'system', 'font_scale', original)
