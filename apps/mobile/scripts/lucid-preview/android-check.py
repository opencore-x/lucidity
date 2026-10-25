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

def compose(kind, suffix=''):
    if kind == 'comment': tap('Reply')
    field = next(n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText')
    touch(field); run('shell', 'input', 'text', '@lu')
    tap('Lucid · assistant · @lucid')
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        fields = [n for n in tree().iter('node') if n.get('class') == 'android.widget.EditText']
        if any(n.get('text', '').startswith('@lucid ') for n in fields): break
    else: raise AssertionError('Mention was not inserted into the editor.')
    run('shell', 'input', 'text', 'summarize%sthis')
    if kind == 'message':
        shot('chat-compose-keyboard'+suffix)
        tap('Send'); wait('summarize this', partial=True); wait('Cancel Lucid request')
        assert all('@lucid' not in n.get('text', '') for n in tree().iter('node') if n.get('class') == 'android.widget.EditText'), 'Send did not clear the composer'
        shot('chat-new-request'+suffix); back()
    else:
        root = tree()
        assert any('@lucid summarize this' in n.get('text', '') for n in root.iter('node'))
        shot('comment-mention-keyboard'+suffix); back(); tap('Cancel')

def activity():
    original = run('shell', 'settings', 'get', 'system', 'font_scale').decode().strip()
    try:
        for scale in ['1.0', '1.4']:
            run('shell', 'settings', 'put', 'system', 'font_scale', scale)
            home()
            for appearance in ['first', 'second']:
                menu('Activity queued'); scrolltap('Activity'); scrolltap('Lucid is waiting')
                shot('activity-waiting-'+scale+'-'+appearance)
                tap('Cancel Lucid request'); wait('Lucid stopped'); tap('Close task'); home()
                menu('Activity completed'); scrolltap('Activity')
                for _ in range(6):
                    if find('Requested by you', tree(), partial=True) is not None: break
                    run('shell', 'input', 'swipe', '540', '1850', '540', '700', '400')
                wait('Requested by you', partial=True)
                shot('activity-reply-'+scale+'-'+appearance)
                tap('Close task'); home(); menu('Appearance')
        print('Activity requests, cancellation and replies passed in both appearances and text sizes.', flush=True)
    finally:
        run('shell', 'settings', 'put', 'system', 'font_scale', original)

wait('Chat queued', seconds=60)
if os.environ.get('LUCID_CHECK_ACTIVITY_ONLY'):
    activity()
    sys.exit(0)
if os.environ.get('LUCID_CHECK_COMPOSERS_ONLY'):
    menu('Comment running'); wait('Stop Lucid'); tap('Stop Lucid'); wait('Lucid stopped', partial=True); compose('comment'); home()
    menu('Chat queued'); compose('message'); home()
    print('Both mention composers passed.', flush=True)
    sys.exit(0)
if not os.environ.get('LUCID_CHECK_FROM_COMPOSERS'):
    menu('Chat queued'); wait('Cancel Lucid request'); shot('chat-queued'); tap('Cancel Lucid request')
    wait('Lucid stopped'); assert find('Cancel Lucid request', tree()) is None; home()
    print('Chat Stop passed.', flush=True)
    menu('Chat completed'); wait('Requested by you', partial=True); tap('View request'); wait('View Lucid reply'); tap('View Lucid reply'); home()
    menu('Older request link'); wait('Later site discussion', partial=True); scrolltap('View request'); wait('View Lucid reply'); shot('chat-old-source'); home()
    menu("Other person's request"); wait('Requested by @ankit', partial=True); assert find('Stop Lucid', tree()) is None; home()
    print('Attribution, source links and invoker controls passed.', flush=True)
menu('Comment running'); wait('Stop Lucid'); tap('Stop Lucid'); wait('Lucid stopped', partial=True); compose('comment'); home()
menu('Chat queued'); compose('message'); home()
print('Comment Stop and both mention composers passed.', flush=True)
original = run('shell', 'settings', 'get', 'system', 'font_scale').decode().strip()
try:
    run('shell', 'settings', 'put', 'system', 'font_scale', '1.4')
    for appearance in ['first', 'second']:
        menu('Chat completed'); wait('Requested by you', partial=True); shot('chat-large-'+appearance); home()
        menu('Comment completed'); scrolltap('View Lucid reply'); wait('Requested by you', partial=True); shot('comment-large-'+appearance); home()
        menu('Comment running'); compose('comment', '-large-'+appearance); home()
        menu('Appearance')
    print('Both appearances at 1.4 text scale passed.', flush=True)
finally:
    run('shell', 'settings', 'put', 'system', 'font_scale', original)
print('Android Lucid invocation checks passed.', flush=True)
