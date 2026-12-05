"""Run against a fresh composer-model-preview launch. No live settings or inference."""
import argparse
import json
from pathlib import Path
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--udid', required=True)
parser.add_argument('--idb', default='idb')
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
checks = []

def element(label, min_height=0):
    until = time.monotonic() + 15
    while time.monotonic() < until:
        nodes = json.loads(subprocess.check_output([args.idb, 'ui', 'describe-all', '--udid', args.udid]))
        found = [n for n in nodes if n.get('AXLabel') == label and n['frame']['height'] >= min_height]
        if found:
            return next((n['frame'] for n in found if n.get('type') == 'Button'), found[0]['frame'])
        time.sleep(.2)
    raise AssertionError('Missing: ' + label)

def tap(label):
    f = element(label)
    if f['y'] + f['height']/2 > 820:
        subprocess.run([args.idb, 'ui', 'swipe', '200', '740', '200', '530', '--duration', '0.5', '--udid', args.udid], check=True)
        time.sleep(.5)
        f = element(label)
    subprocess.run([args.idb, 'ui', 'tap', str(round(f['x'] + f['width']/2)), str(round(f['y'] + f['height']/2)), '--udid', args.udid], check=True)
    time.sleep(.6)

def check(name, label):
    element(label)
    subprocess.run(['xcrun', 'simctl', 'io', args.udid, 'screenshot', str(args.output / (name + '.png'))], check=True, capture_output=True)
    checks.append({'state': name, 'label': label})
    print(json.dumps(checks[-1]), flush=True)

def effort(stop, label):
    f = element('Reasoning effort', min_height=44)
    x = f['x'] + 12 + (f['width'] - 24) * stop / 4
    subprocess.run([args.idb, 'ui', 'tap', str(round(x)), str(round(f['y'] + f['height']/2)), '--udid', args.udid], check=True)
    element(label)

base = 'Model and effort, Codex GPT-5.4'
tap('Worktree A')
check('a-inherited', base)
tap(base)
element('Conversation model')
effort(3, 'High')
tap('Done')
check('a-high', base + ', High')
tap('Worktree B')
check('b-inherited', base)
tap(base)
effort(4, 'XHigh')
tap('Done')
check('b-xhigh', base + ', XHigh')
tap('Main checkout')
check('main-unchanged', base)
tap('Global defaults')
check('defaults-unchanged', base)
tap('Worktree A')
check('a-still-high', base + ', High')
tap('Change appearance')
check('a-light', base + ', High')
tap('Disconnect computer')
check('a-offline', base + ', High')
tap('Reconnect computer')
check('a-reconnected', base + ', High')
tap('Retain Claude session')
check('retained-claude', 'Model and effort, Claude Sonnet 4.6, High')
tap('Model and effort, Claude Sonnet 4.6, High')
element('Conversation model')
tap('Opus 4.6')
tap('Done')
check('retained-claude-local-model', 'Model and effort, Claude Opus 4.6, High')
(args.output / 'results.json').write_text(json.dumps(checks, indent=2) + '\n')
