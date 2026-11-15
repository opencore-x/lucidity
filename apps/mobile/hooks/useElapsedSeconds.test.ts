import * as React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useElapsedSeconds } from './useElapsedSeconds';
import type { TurnTiming } from '@lucidity/shared';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('reopening a turn restores elapsed time and completion freezes its saved duration', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 20_000 });
  let shown = 0;
  function Probe({ active, timing }: { active: boolean; timing: TurnTiming }) {
    shown = useElapsedSeconds(active, timing);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(Probe, { active: true, timing: { startedAt: 10_000 } })); });
  assert.equal(shown, 10);
  await act(async () => { t.mock.timers.tick(2_000); });
  assert.equal(shown, 12);
  await act(async () => root.unmount());
  t.mock.timers.tick(30_000);
  await act(async () => { root = create(React.createElement(Probe, { active: true, timing: { startedAt: 10_000 } })); });
  assert.equal(shown, 42);
  await act(async () => root.update(React.createElement(Probe, { active: false, timing: { startedAt: 10_000, finishedAt: 50_000 } })));
  assert.equal(shown, 40);
  await act(async () => { t.mock.timers.tick(60_000); });
  assert.equal(shown, 40);
  await act(async () => root.unmount());
});
