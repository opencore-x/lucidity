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
    run('shell', 'am', 'force-stop', 'com.lucidity.app')
    run('shell', 'am', 'start', '-n', 'com.lucidity.app/.MainActivity')
    wait('Repository request', seconds=60)
    for appearance in ['first', 'second']:
        menu('Repository request'); tap('Repository and worktree'); wait('Stop Lucid')
        scrolltap('Allow repository routing')
        scrolltap('Turn off repository routing')
        wait('Allow repository routing')
        shot('routing-consent-' + appearance)
        touch(to_top('Synthetic documentation'))
        touch(to_top('Stop Lucid'))
        wait('Stopped.', partial=True)
        scrolltap('Use Synthetic documentation for this conversation')
        wait('Forget Linked: Synthetic documentation for this conversation')
        shot('routing-saved-choices-' + appearance)
        tap('Forget Linked: Synthetic documentation for this conversation')
        wait('Use Synthetic documentation for this conversation')
        tap('Forget Learned from your choice: Synthetic documentation for this conversation')
        wait('No saved choices for this request.')
        to_top('Stopped. Lucid will not publish a reply.')
        shot('routing-stopped-' + appearance)
        assert find('Stop Lucid', tree()) is None
        for _ in range(6):
            node = find('Open Synthetic documentation', tree(), partial=True)
            if node is not None: touch(node); break
            run('shell', 'input', 'swipe', '540', '1800', '540', '600', '400')
        wait('Saved Code worktree')
        home(); menu('Appearance')
    print('Android routing: consent, revoke, change, Stop, saved choices, forgetting and Code navigation passed in both appearances at 1.4 text scale.', flush=True)
finally:
    run('shell', 'settings', 'put', 'system', 'font_scale', original)
