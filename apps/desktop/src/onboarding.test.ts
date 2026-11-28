import test from 'node:test';
import assert from 'node:assert/strict';
import { needsOnboarding, onboardingChoices, onboardingComputer } from './onboarding.js';
import type { ConnectionView } from './protocol.js';

test('onboarding completion and migration stay scoped to the signed-in account', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null };
  assert.equal(needsOnboarding('new', storage), true);
  for (const key of ['desktop-onboarding', 'desktop-mode', 'handle-offered']) {
    values.clear(); values.set(`${key}:existing`, key === 'desktop-onboarding' ? 'done' : 'code');
    assert.equal(needsOnboarding('existing', storage), false);
    assert.equal(needsOnboarding('new', storage), true);
  }
  assert.equal(needsOnboarding('new', { getItem() { throw Error('storage unavailable'); } }), true);
});

test('setup only advances for the chosen host with a live compatible connection', () => {
  const view = { auth: 'signed-in', connected: true, localComputerId: 'local', presence: { computer: { id: 'remote', name: 'Studio PC' }, daemonConnected: true, readOnly: false } } as ConnectionView;
  assert.equal(onboardingComputer(view, 'local').ready, false);
  assert.equal(onboardingComputer(view, 'remote').writable, true);
  for (const patch of [{ connected: false }, { workReady: false }, { presence: null }]) {
    assert.equal(onboardingComputer({ ...view, ...patch }, 'remote').ready, false);
  }
  assert.equal(onboardingComputer({ ...view, presence: { ...view.presence!, readOnly: true } }, 'remote').writable, false);
  assert.equal(onboardingComputer({ ...view, presence: { ...view.presence!, daemonConnected: false } }, 'remote').ready, false);
  assert.equal(onboardingComputer({ ...view, workReady: false }, 'remote').online, true);
  assert.equal(onboardingComputer({ ...view, localComputerId: 'remote' }, 'local').writable, true);
  assert.equal(onboardingComputer({ ...view, localComputerId: 'remote' }, 'remote').ready, false);
});

test('only confirmed absence recommends local setup; an offline paired host remains selectable', () => {
  const view: ConnectionView = { auth: 'signed-in', connected: true, presence: { type: 'presence' as const, daemonConnected: false, computer: null } };
  assert.equal(onboardingChoices(view).unpaired, true);
  assert.equal(onboardingChoices(view).remoteAvailable, false);
  for (const patch of [{ connected: false }, { presence: null }, { presence: { type: 'presence' as const, daemonConnected: false } }]) {
    const choices = onboardingChoices({ ...view, ...patch });
    assert.equal(choices.unpaired, false);
    assert.equal(choices.remoteAvailable, false);
    assert.match(choices.remoteDescription, /Checking/);
  }
  const paired = { ...view, presence: { type: 'presence' as const, daemonConnected: false, computer: { id: 'remote', name: 'Studio PC', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() } } };
  assert.equal(onboardingChoices(paired).remoteAvailable, true);
  assert.equal(onboardingChoices(paired).unpaired, false);
  const local = { ...paired, localComputerId: paired.presence.computer.id };
  assert.equal(onboardingChoices(local).pairedHere, true);
  assert.equal(onboardingChoices(local).remoteAvailable, false);
  assert.match(onboardingChoices(local).remoteDescription, /this one/);
});
