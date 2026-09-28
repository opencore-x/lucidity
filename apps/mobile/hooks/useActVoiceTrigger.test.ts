import * as React from 'react';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useActVoiceTrigger } from './useActVoiceTrigger';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type State = { active: boolean; presses: number; sessionOpen: boolean; resumeAfterSilence?: boolean };

async function setup(t: TestContext, initial: State) {
  const calls: string[] = [];
  let root!: ReactTestRenderer;
  function Probe(state: State) {
    useActVoiceTrigger({
      ...state,
      // Deliberately new callbacks each render: microphone state changes must not replay a tap.
      openSession: () => calls.push('listen'),
      toggle: () => calls.push('toggle'),
    });
    return null;
  }
  await act(async () => { root = create(React.createElement(Probe, initial)); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    calls,
    update: async (state: State) => {
      await act(async () => root.update(React.createElement(Probe, state)));
    },
  };
}

test('one lightning tap starts listening, and microphone readiness does not toggle it off', async (t) => {
  const pill = await setup(t, { active: false, presses: 0, sessionOpen: false });
  assert.deepEqual(pill.calls, []);
  await pill.update({ active: true, presses: 1, sessionOpen: false });
  assert.deepEqual(pill.calls, ['listen']);
  await pill.update({ active: true, presses: 1, sessionOpen: true });
  await pill.update({ active: true, presses: 1, sessionOpen: true });
  assert.deepEqual(pill.calls, ['listen']);
});

test('the opening tap still starts listening when the pill mounts after the press', async (t) => {
  const pill = await setup(t, { active: true, presses: 5, sessionOpen: false });
  assert.deepEqual(pill.calls, ['listen']);
  await pill.update({ active: true, presses: 5, sessionOpen: true });
  assert.deepEqual(pill.calls, ['listen']);
});

test('reopening starts listening even while the old session state is still closing', async (t) => {
  const pill = await setup(t, { active: true, presses: 1, sessionOpen: false });
  await pill.update({ active: false, presses: 1, sessionOpen: true });
  await pill.update({ active: true, presses: 2, sessionOpen: true });
  assert.deepEqual(pill.calls, ['listen', 'listen']);
});

test('further presses toggle the open session; a hidden pill never captures', async (t) => {
  const pill = await setup(t, { active: true, presses: 1, sessionOpen: false });
  await pill.update({ active: true, presses: 2, sessionOpen: true });
  await pill.update({ active: true, presses: 3, sessionOpen: true });
  await pill.update({ active: false, presses: 4, sessionOpen: false });
  assert.deepEqual(pill.calls, ['listen', 'toggle', 'toggle']);
});

test('an empty recognizer result resumes listening without another lightning tap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pill = await setup(t, { active: true, presses: 1, sessionOpen: false });
  await pill.update({ active: true, presses: 1, sessionOpen: true, resumeAfterSilence: true });
  assert.deepEqual(pill.calls, ['listen']);
  await act(async () => { t.mock.timers.tick(250); });
  assert.deepEqual(pill.calls, ['listen', 'listen']);
  await pill.update({ active: true, presses: 1, sessionOpen: true, resumeAfterSilence: false });
  await act(async () => { t.mock.timers.tick(1000); });
  assert.deepEqual(pill.calls, ['listen', 'listen']);
});

test('closing or a blocked capture cancels the pending silence restart', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pill = await setup(t, { active: true, presses: 1, sessionOpen: false });
  await pill.update({ active: true, presses: 1, sessionOpen: true, resumeAfterSilence: true });
  await pill.update({ active: true, presses: 1, sessionOpen: true, resumeAfterSilence: false });
  await act(async () => { t.mock.timers.tick(1000); });
  assert.deepEqual(pill.calls, ['listen']);
  await pill.update({ active: true, presses: 1, sessionOpen: true, resumeAfterSilence: true });
  await pill.update({ active: false, presses: 1, sessionOpen: false });
  await act(async () => { t.mock.timers.tick(1000); });
  assert.deepEqual(pill.calls, ['listen']);
});
