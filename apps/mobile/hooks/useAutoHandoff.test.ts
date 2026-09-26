import * as React from 'react';
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, create } from 'react-test-renderer';
import { useAutoHandoff } from './useAutoHandoff';
import { useActVoiceTrigger } from './useActVoiceTrigger';
import type { FastHandoff } from '../lib/fastHandoff';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const handoff = (eventId: string): FastHandoff => ({ eventId, turnId: 'turn', original: 'Plan my week', remaining: ['Plan my week'], completed: [], startedAt: 1 });

test('effect replay and re-renders cannot dispatch the same handoff twice', async () => {
  const sent: string[] = [];
  function Probe({ enabled, id }: { enabled: boolean; id: string }) {
    useAutoHandoff(enabled, handoff(id), (next) => sent.push(next.eventId));
    return null;
  }
  const render = (enabled: boolean, id: string) => React.createElement(React.StrictMode, null, React.createElement(Probe, { enabled, id }));
  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(render(true, 'first')); });
  await act(async () => root.update(render(true, 'first')));
  await act(async () => root.update(render(false, 'first')));
  await act(async () => root.update(render(true, 'first')));
  assert.deepEqual(sent, ['first']);
  await act(async () => root.update(render(false, 'dismissed')));
  assert.deepEqual(sent, ['first'], 'a late classification cannot transfer after dismissal');
  await act(async () => root.update(render(true, 'second')));
  assert.deepEqual(sent, ['first', 'second']);
  await act(async () => root.unmount());
});

test('automatic microphone capture does not reopen during a handoff', async () => {
  const calls: string[] = [];
  let target = 'act';
  function Probe({ active, presses, source }: { active: boolean; presses: number; source?: FastHandoff }) {
    const [route, setRoute] = React.useState<'act' | 'ask'>('act');
    const [sessionOpen, setSessionOpen] = React.useState(false);
    target = route;
    useAutoHandoff(active && route === 'act' && !!source, source, () => {
      calls.push('cancel', 'transfer');
      setSessionOpen(false);
      setRoute('ask');
    });
    useActVoiceTrigger({
      active, presses, sessionOpen,
      openSession: () => { calls.push('listen'); setSessionOpen(true); },
      toggle: () => { calls.push('toggle'); setSessionOpen(false); },
    });
    return null;
  }
  const render = (presses: number, source?: FastHandoff) => React.createElement(React.StrictMode, null,
    React.createElement(Probe, { active: true, presses, source }));
  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(render(1)); });
  assert.deepEqual(calls, ['listen']);
  await act(async () => root.update(render(1, handoff('transfer'))));
  assert.deepEqual(calls, ['listen', 'cancel', 'transfer']);
  assert.equal(target, 'ask');
  await act(async () => root.update(render(1, handoff('transfer'))));
  assert.deepEqual(calls, ['listen', 'cancel', 'transfer'], 'microphone readiness and rerenders cannot replay the opening tap');
  await act(async () => root.update(render(2)));
  assert.equal(target, 'ask', 'an explicit follow-up keeps the Chat route');
  assert.deepEqual(calls, ['listen', 'cancel', 'transfer', 'listen']);
  await act(async () => root.unmount());
});
