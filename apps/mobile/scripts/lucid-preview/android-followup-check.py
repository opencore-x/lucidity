"""Exercise the production Lucid discussion UI with synthetic services on an emulator."""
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
        dumped = run('shell', 'uiautomator', 'dump', '/sdcard/lucid-check.xml')
        if b'dumped to:' in dumped:
            return ET.fromstring(run('exec-out', 'cat', '/sdcard/lucid-check.xml'))
    raise AssertionError('Android did not return a fresh accessibility tree.')

def find(label, root, partial=False):
    # Prefer the actual control over a separate visible label with the same text.
    for node in sorted(root.iter('node'), key=lambda n: n.get('clickable') != 'true'):
        labels = [node.get('text', ''), node.get('content-desc', '')]
        if any(label.casefold() in s.casefold() if partial else label.casefold() == s.casefold() for s in labels):
            bounds = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]: return node
    return None

def wait(label, seconds=20, partial=False):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try: root = tree()
        except (AssertionError, subprocess.TimeoutExpired): continue
        node = find(label, root, partial)
        if node is not None: return node
    if 'root' in locals(): (out/'failure.xml').write_bytes(ET.tostring(root))
    raise AssertionError('Missing: ' + label)

def touch(node):
    a, b, c, d = map(int, re.findall(r'\d+', node.get('bounds')))
    run('shell', 'input', 'tap', str((a+c)//2), str((b+d)//2))

def tap(label): touch(wait(label))
def scrolltap(label):
    for _ in range(5):
        node = find(label, tree())
        if node is not None: touch(node); return
        run('shell', 'input', 'swipe', '540', '1850', '540', '700', '400')
    raise AssertionError('Scrolled control missing: ' + label)
def back(): run('shell', 'input', 'keyevent', '4')
def shot(name): (out/(name+'.png')).write_bytes(run('exec-out', 'screencap', '-p'))
def menu(label):
    for _ in range(4):
        node = find(label, tree())
        if node is not None: touch(node); return
        run('shell', 'input', 'swipe', '540', '1800', '540', '500', '350')
    raise AssertionError('Menu item missing: '+label)

def home():
    for _ in range(6):
        if find('Lucid preview', tree()) is not None:
            for _ in range(3):
                if find('Appearance', tree()) is not None: return
                run('shell', 'input', 'swipe', '540', '500', '540', '1800', '350')
            raise AssertionError('Preview menu did not scroll to the top.')
        back()
    raise AssertionError('Could not return to the preview menu.')


def to_top(label):
    for _ in range(8):
        node = find(label, tree())
        if node is not None: return node
        run('shell', 'input', 'swipe', '540', '600', '540', '1900', '400')
    raise AssertionError('Top control missing: ' + label)

original = run('shell', 'settings', 'get', 'system', 'font_scale').decode().strip()
try:
    run('shell', 'settings', 'put', 'system', 'font_scale', '1.4')
    run('shell', 'am', 'start', '-n', 'com.lucidity.app/.MainActivity')
    home()
    for appearance in ['first', 'second']:
        menu('Private reminder request'); tap('Private follow-up')
        wait('Choose an exact time', partial=True)
        shot('followup-details-' + appearance)
        scrolltap('Time: 14:30'); tap('OK')
        scrolltap('Condition'); tap('If Ankit has not replied')
        scrolltap('Save reminder')
        to_top('Scheduled privately. Only you receive this reminder.')
        shot('followup-scheduled-' + appearance)
        tap('Open source'); wait('Confirm the north wall measurement', partial=True)
        wait('Latest messages'); back()
        scrolltap('Cancel reminder')
        to_top('Cancelled by you.')
        shot('followup-cancelled-' + appearance)
        home(); menu('Appearance')
    menu('Unavailable reminder')
    wait('The source changed or is no longer available.')
    assert find('Open source', tree()) is None
    assert find('Reminder text', tree()) is None
    shot('followup-unavailable')
    print('Android follow-ups: condition, save, exact source, cancellation and unavailable source passed in both appearances at 1.4 text scale.', flush=True)
finally:
    run('shell', 'settings', 'put', 'system', 'font_scale', original)
