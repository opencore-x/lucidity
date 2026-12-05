import argparse
import json, subprocess, time
from pathlib import Path
parser = argparse.ArgumentParser()
parser.add_argument('--udid', required=True)
parser.add_argument('--idb', default='idb')
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
udid, idb, out = args.udid, args.idb, args.output
out.mkdir(parents=True, exist_ok=True)
checks = []
def tree():
    return json.loads(subprocess.check_output([idb, 'ui', 'describe-all', '--udid', udid]))
def element(label, min_height=0):
    until = time.monotonic() + 12
    while time.monotonic() < until:
        nodes = tree()
        assert not any('provider default' in str(n.get('AXLabel', '')).lower() for n in nodes)
        found = [n for n in nodes if n.get('AXLabel') == label and n['frame']['height'] >= min_height]
        if found: return found[0]['frame']
        time.sleep(.2)
    raise AssertionError('Missing: ' + label)
def tap(label):
    f = element(label)
    subprocess.run([idb, 'ui', 'tap', '--udid', udid, str(round(f['x'] + f['width']/2)), str(round(f['y'] + f['height']/2))], check=True)
    time.sleep(.8)
def check(name, label):
    element(label)
    checks.append({'state': name, 'label': label})
    subprocess.run(['xcrun', 'simctl', 'io', udid, 'screenshot', str(out / (name + '.png'))], check=True, capture_output=True)
    print(json.dumps(checks[-1]), flush=True)
check('codex-dark', 'Model and effort, Codex GPT-5.4')
tap('Model and effort, Codex GPT-5.4')
element('GPT-5.4 · Automatic')
f = element('Reasoning effort', min_height=44)
x = f['x'] + 12 + (f['width'] - 24) * 3 / 4
subprocess.run([idb, 'ui', 'tap', '--udid', udid, str(round(x)), str(round(f['y'] + f['height']/2))], check=True)
element('High')
tap('Done')
check('codex-high', 'Model and effort, Codex GPT-5.4, High')
tap('Use Claude')
check('claude-dark', 'Model and effort, Claude Opus 4.6')
tap('Disconnect computer')
check('claude-offline', 'Model and effort, Claude Opus 4.6')
tap('Switch account')
check('other-account-offline', 'Model and effort, Claude · Model unavailable')
tap('Reconnect computer')
check('claude-reconnected', 'Model and effort, Claude Opus 4.6')
tap('Retain Claude session')
check('retained-claude', 'Model and effort, Claude Sonnet 4.6, High')
tap('Change appearance')
check('claude-light', 'Model and effort, Claude Sonnet 4.6, High')
(out / 'results.json').write_text(json.dumps(checks, indent=2) + '\n')
