import * as React from 'react';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AskMessage } from './useLucidAsk';
import { CONNECTION_NOTICE_DELAY_MS as DELAY, useTurnConnectionNotice } from './useTurnConnectionNotice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function setup(t: TestContext, aggregateRecovery = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let message: AskMessage = { id: 'one', role: 'lucid', text: '', state: 'sending' };
  let shown = false;
  let root!: ReactTestRenderer;
  function Probe({ message }: { message: AskMessage }) {
    shown = useTurnConnectionNotice(message, aggregateRecovery);
    return null;
  }
  await act(async () => { root = create(React.createElement(Probe, { message })); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    shown: () => shown,
    update: async (patch: Partial<AskMessage>) => {
      message = { ...message, ...patch };
      await act(async () => root.update(React.createElement(Probe, { message })));
    },
    tick: async (ms: number) => { await act(async () => t.mock.timers.tick(ms)); },
  };
}

test('Code uses the transcript recovery indicator without an interrupted row timer', async t => {
  const ui = await setup(t, true);
  await ui.update({ state: 'interrupted', startedAt: 1_000 });
  assert.equal(ui.shown(), true, 'an incomplete label needs no waiting period');
  await ui.tick(DELAY * 3);
  assert.equal(ui.shown(), true);
  await ui.update({ state: 'sending' });
  assert.equal(ui.shown(), false, 'a genuinely new send still has its own delay');
});

test('normal receipt and startup never reveal waiting copy', async t => {
  const ui = await setup(t);
  assert.equal(ui.shown(), false);
  await ui.tick(300);
  await ui.update({ state: 'queued' });
  assert.equal(ui.shown(), false);
  await ui.tick(700);
  await ui.update({ state: 'streaming' });
  await ui.tick(DELAY);
  await ui.update({ state: 'interrupted' });
  assert.equal(ui.shown(), false, 'the old send timer cannot reveal a new reconnect');
  await ui.tick(500);
  await ui.update({ state: 'streaming' });
  await ui.tick(DELAY);
  await ui.update({ state: 'interrupted' });
  assert.equal(ui.shown(), false, 'a brief reconnect does not expire the next grace period');
});

test('a sustained wait becomes visible without note or receipt changes resetting the deadline', async t => {
  const ui = await setup(t);
  await ui.tick(1_000);
  await ui.update({ state: 'queued', note: 'Computer offline' });
  await ui.tick(DELAY - 1_000 - 1);
  assert.equal(ui.shown(), false);
  await ui.tick(1);
  assert.equal(ui.shown(), true);
  await ui.update({ note: 'Waiting for computer…' });
  assert.equal(ui.shown(), true);
  await ui.update({ state: 'streaming' });
  await ui.update({ state: 'interrupted' });
  assert.equal(ui.shown(), false);
  await ui.tick(DELAY);
  assert.equal(ui.shown(), true);
});

test('terminal failures show immediately and a different message gets a fresh grace period', async t => {
  const ui = await setup(t);
  await ui.update({ state: 'error', note: 'Authentication required' });
  assert.equal(ui.shown(), true);
  await ui.update({ state: 'incomplete' });
  assert.equal(ui.shown(), true);
  await ui.update({ state: 'sending' });
  await ui.tick(DELAY);
  assert.equal(ui.shown(), true);
  await ui.update({ id: 'two' });
  assert.equal(ui.shown(), false);
});
