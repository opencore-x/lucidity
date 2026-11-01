import * as React from 'react';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { UsageSection } from '../lib/aiUsage';
import { useUsageLoading } from './useUsageLoading';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function section(provider: UsageSection['provider'], state: 'pending' | 'ready' | 'error' | 'refreshing'): UsageSection {
  return { provider, loading: state === 'pending' || state === 'refreshing', stale: state !== 'ready',
    data: state === 'ready' || state === 'refreshing' ? { provider, status: 'available', sampledAt: '2026-10-30T00:00:00Z', windows: [] } : undefined,
    notice: state === 'error' ? 'Couldn’t refresh' : undefined };
}
const pending = () => [section('fast-ai', 'pending'), section('claude', 'pending'), section('codex', 'pending')];

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let loading = false;
  let root!: ReactTestRenderer;
  let props = { open: true, sections: pending(), account: 'one' };
  function Probe(value: typeof props) {
    loading = useUsageLoading(value.open, value.sections, value.account);
    return null;
  }
  await act(async () => { root = create(React.createElement(Probe, props)); });
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    loading: () => loading,
    update: async (patch: Partial<typeof props>) => {
      props = { ...props, ...patch };
      await act(async () => root.update(React.createElement(Probe, props)));
    },
    tick: async (ms: number) => { await act(async () => t.mock.timers.tick(ms)); },
  };
}

test('Fast AI arriving first keeps the orb until all readings finish, without a minimum delay', async t => {
  const sheet = await setup(t);
  await sheet.tick(250);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'pending'), section('codex', 'pending')] });
  assert.equal(sheet.loading(), true);
  await sheet.tick(1750);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'ready'), section('codex', 'ready')] });
  assert.equal(sheet.loading(), false);
});

test('partial arrivals do not restart the six-second deadline and late results stay visible', async t => {
  const sheet = await setup(t);
  await sheet.tick(1000);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'pending'), section('codex', 'pending')] });
  await sheet.tick(4999);
  assert.equal(sheet.loading(), true);
  await sheet.tick(1);
  assert.equal(sheet.loading(), false);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'ready'), section('codex', 'pending')] });
  assert.equal(sheet.loading(), false);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'ready'), section('codex', 'ready')] });
  assert.equal(sheet.loading(), false);
});

test('even when every request stalls the orb gives way after six seconds', async t => {
  const sheet = await setup(t);
  await sheet.tick(6000);
  assert.equal(sheet.loading(), false);
});

test('failed providers settle the wait and saved readings remain available during refresh', async t => {
  const sheet = await setup(t);
  await sheet.update({ sections: [section('fast-ai', 'ready'), section('claude', 'error')] });
  assert.equal(sheet.loading(), false);
  await sheet.update({ sections: [section('fast-ai', 'refreshing'), section('claude', 'refreshing')] });
  assert.equal(sheet.loading(), false);
  await sheet.update({ sections: [section('fast-ai', 'ready')] });
  assert.equal(sheet.loading(), false);
});

test('closing cancels the old deadline and reopening gets the full waiting budget', async t => {
  const sheet = await setup(t);
  await sheet.tick(5000);
  await sheet.update({ open: false });
  assert.equal(sheet.loading(), false);
  await sheet.tick(2000);
  await sheet.update({ open: true });
  assert.equal(sheet.loading(), true);
  await sheet.tick(5999);
  assert.equal(sheet.loading(), true);
  await sheet.tick(1);
  assert.equal(sheet.loading(), false);
  await sheet.update({ open: false });
  await sheet.update({ open: true });
  assert.equal(sheet.loading(), true);
});

test('switching accounts does not inherit an expired fallback', async t => {
  const sheet = await setup(t);
  await sheet.tick(6000);
  await sheet.update({ account: 'two' });
  assert.equal(sheet.loading(), true);
  await sheet.tick(5999);
  assert.equal(sheet.loading(), true);
  await sheet.tick(1);
  assert.equal(sheet.loading(), false);
});
