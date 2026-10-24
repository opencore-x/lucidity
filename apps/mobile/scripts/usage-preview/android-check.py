"""Check the real Usage sheet and hook with synthetic sources on a disposable emulator."""
import os, re, subprocess, sys, time, xml.etree.ElementTree as ET
from pathlib import Path
serial = sys.argv[1]
assert serial.startswith('emulator-'), 'Use a disposable emulator, not a physical phone.'
adb = [os.environ.get('ADB', 'adb'), '-s', serial]
out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
def run(*args): return subprocess.check_output(adb + list(args), timeout=30)
def tree():
    run('shell', 'uiautomator', 'dump', '/sdcard/usage-check.xml')
    return ET.fromstring(run('exec-out', 'cat', '/sdcard/usage-check.xml'))
def find(label, root):
    return next((n for n in root.iter('node') if label in (n.get('text'), n.get('content-desc'), n.get('resource-id'))), None)
def wait(label, seconds=35):
    until = time.monotonic()+seconds
    while time.monotonic()<until:
        node = find(label, tree())
        if node is not None: return node
    raise AssertionError('Missing: '+label)
def tap(label):
    n=wait(label); a,b,c,d=map(int,re.findall(r'\d+', n.get('bounds')))
    assert c>a and d>b, 'Clipped: '+label
    run('shell','input','tap',str((a+c)//2),str((b+d)//2))
def shot(name): (out/(name+'.png')).write_bytes(run('exec-out','screencap','-p'))
def close(): run('shell','input','keyevent','4')
wait('LIVE',90); tap('LOADING'); wait('Checking usage…'); shot('loading-dark'); close()
tap('LIVE'); wait('67% used'); wait('Claude'); shot('dark'); close()
tap('OFFLINE'); wait('67% used'); assert any('Computer offline' in n.get('text','') for n in tree().iter('node')); shot('offline'); close()
tap('CHANGE APPEARANCE'); tap('LIVE'); wait('67% used'); shot('light'); close()
tap('EXTRA'); wait('100% used'); run('shell','input','swipe','500','2200','500','1400','450'); wait('Codex'); shot('extra-scrolled'); close()
tap('UNAVAILABLE'); wait('Couldn’t refresh'); assert find('0% used',tree()) is None; shot('unavailable'); close()
tap('FAST-ONLY'); wait('12% used'); assert find('Claude',tree()) is None; shot('fast-only'); close()
tap('SWITCH ACCOUNT'); wait('Couldn’t refresh'); assert find('67% used',tree()) is None; shot('other-account'); close()
print('Android Usage states passed.', flush=True)
