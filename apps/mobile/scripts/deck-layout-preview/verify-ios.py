"""Exercise the real Dashboard's native layout with the isolated preview running."""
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

def ui(command, *values):
    return subprocess.check_output([args.idb, 'ui', command, '--udid', args.udid, *map(str, values)], text=True)

def element(label=None):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        tree = json.loads(ui('describe-all'))
        width = next((item['frame']['width'] for item in tree if item.get('type') == 'Application'), 0)
        matches = [item for item in tree if (item.get('type') == 'Application' if label is None else item.get('AXLabel') == label)
                   and 0 <= item['frame']['x'] < width]
        if matches:
            return matches[0]['frame']
        time.sleep(0.2)
    raise AssertionError(f'Missing element: {label}')

def tap(label):
    frame = element(label)
    ui('tap', round(frame['x'] + frame['width'] / 2), round(frame['y'] + frame['height'] / 2))
    time.sleep(0.6)

def top():
    edge = round(element()['width'] - 12)
    ui('swipe', '--duration', 0.4, edge, 260, edge, 700)
    time.sleep(2)

results = []
def check(name, eyebrow='SIGNIN', baseline_top=None, action='Open task'):
    caption, button, pager = element(eyebrow), element(action), element('Dashboard cards')
    screen = element()
    trailing = element('1h ago' if action == 'Open task' else 'About habit contributions')
    card_width = trailing['x'] + trailing['width'] + 24 - (button['x'] - 24)
    card_top = caption['y'] - 24
    card_bottom = button['y'] + button['height'] + 24
    expected_height = round((screen['width'] - 32) * 4 / 3)
    assert abs(card_width - (screen['width'] - 32)) < 1, (name, 'Card width changed', card_width)
    assert abs(card_bottom - card_top - expected_height) < 1, (name, card_top, card_bottom, expected_height)
    assert abs(pager['y'] - card_bottom - 4) < 1, (name, 'Pager/card gap changed')
    if baseline_top is not None:
        assert abs(card_top - baseline_top) < 1, (name, 'Empty band appeared above card', card_top, baseline_top)
    results.append({'scenario': name, 'width': card_width, 'height': card_bottom - card_top, 'top': card_top})
    subprocess.run(['xcrun', 'simctl', 'io', args.udid, 'screenshot', str(args.output / f'{name}.png')], check=True, capture_output=True)
    print(json.dumps(results[-1]), flush=True)
    return card_top

tap('Layout controls')
tap('Dark appearance')
tap('Back to dashboard')
top()
baseline = check('dark-initial')
tap('Open task')
tap('Keyboard layout check')
tap('Back to dashboard')
top()
check('dark-after-keyboard', baseline_top=baseline)
ui('swipe', '--duration', 0.3, 365, 430, 70, 430)
time.sleep(1)
check('short-card', 'TODAY', baseline)
ui('swipe', '--duration', 0.3, 70, 430, 365, 430)
time.sleep(1)
tap('Layout controls')
tap('Reload cards')
top()
check('after-content-refresh', baseline_top=baseline)
tap('Layout controls')
tap('Light appearance')
tap('Back to dashboard')
top()
check('light-after-navigation', baseline_top=baseline)
tap('Open task')
tap('Keyboard layout check')
tap('Back to dashboard')
top()
check('light-after-keyboard', baseline_top=baseline)
ui('swipe', '--duration', 0.3, 365, 430, 70, 430)
time.sleep(1)
ui('swipe', '--duration', 0.3, 365, 430, 70, 430)
time.sleep(1)
check('habit-front', 'Guitar practice', baseline, 'Mark today')
tap('Edit this habit')
tap('Habit name')
tap('Show habit contributions')
top()
check('habit-after-keyboard', 'Guitar practice', baseline, 'Mark today')
(args.output / 'results.json').write_text(json.dumps(results, indent=2) + '\n')
