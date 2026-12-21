import assert from 'node:assert/strict';
import test from 'node:test';
import { settingsFixture } from '../../apps/desktop/renderer/offlineDesktop.fixture.js';
import type { ComputerSettingsRequests, ComputerSettingsState } from '../../apps/desktop/src/computerSettings.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { DaemonConfigViewSchema } from '../../packages/shared/src/index.js';
import { account, computerId, devices } from './fixture.js';

const config = DaemonConfigViewSchema.parse({
  machineName: 'Fixture computer', briefingTime: '08:00', delivery: 'stdout', weeklyReview: false,
  chatModel: 'sonnet', chatEffort: 'low', codeModel: 'sonnet', codeEffort: 'low', timezone: null,
  weeklyReviewDay: 0, weeklyReviewTime: '18:00', reflect: false, allowInPlace: false,
  apiUrl: 'https://offline.invalid', chatPort: 0, shellCwd: '/fixture', vaultPath: '/fixture',
  notesPath: null, workspaceRoot: null, repos: [], repoRoots: [], hasOauthToken: false, agentMode: 'off',
  capabilities: { tasks: false, memory: false, connected: false, automations: false },
});
const live: ConnectionView = {
  auth: 'signed-in', account, connected: true, workReady: true,
  device: { id: devices.host, name: 'Fixture desktop', kind: 'desktop' },
  presence: {
    type: 'presence', daemonConnected: true, readOnly: false,
    computer: { id: computerId, name: 'Fixture computer', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
  },
};
const offline: ConnectionView = { ...live, connected: false, presence: null };

test('Settings scopes drafts, reads and interrupted saves across reconnects', async t => {
  type Result = ComputerSettingsState;
  let reads = 0;
  let release: ((result: Result) => void) | undefined;
  let hold = false;
  let currentConfig = config;
  let readError: string | undefined;
  const writes: { input: ComputerSettingsRequests['saveComputerSettings']['input']; resolve: (saved: Result) => void; reject: (error: Error) => void }[] = [];
  const renderer = await settingsFixture(live, async () => {
    reads++;
    if (readError) throw Error(readError);
    return hold ? new Promise<Result>(resolve => { release = resolve; }) : { computerId, config: currentConfig };
  }, input => new Promise((resolve, reject) => { writes.push({ input, resolve, reject }); }));
  try {
    await renderer.waitForSettings();
    await renderer.edit('Unsaved name');
    for (let cycle = 0; cycle < 20; cycle++) {
      await renderer.change(offline);
      assert.equal(renderer.view.connected, false);
      assert.equal(renderer.view.writable, false);
      assert.equal(renderer.machineName(), 'Unsaved name');
      await renderer.change(live);
      assert.equal(renderer.machineName(), 'Unsaved name');
      assert.equal(renderer.view.dirty, true);
    }
    assert.equal(reads, 1, 'reconnect does not overwrite or re-fetch a dirty draft');
    await renderer.active(false);
    await renderer.change(offline);
    await renderer.change(live);
    await renderer.reload();
    assert.equal(reads, 1, 'hidden settings never load, including on reconnect');
    for (const change of [
      { ...live, account: { ...account, id: 'other' } },
      { ...live, presence: { ...live.presence!, computer: { ...live.presence!.computer!, id: 'other' } } },
      { ...live, device: { ...live.device!, id: devices.macbook } },
      { ...offline, signInRequired: true },
      { ...offline, auth: 'signed-out' as const, account: undefined },
    ]) {
      await renderer.active(true);
      await renderer.waitForSettings();
      await renderer.edit('Private edit');
      hold = true;
      await renderer.reload();
      assert.ok(release, 'the previous owner has a pending read');
      await renderer.active(false);
      await renderer.change(change);
      assert.equal(renderer.view.loaded, null);
      await renderer.settle(() => release!({ computerId, config: { ...config, machineName: 'Late private value' } }));
      assert.equal(renderer.view.loaded, null);
      hold = false;
      release = undefined;
      await renderer.change(live);
    }
    await renderer.active(true);
    await renderer.waitForSettings();
    assert.equal(renderer.machineName(), config.machineName);

    await t.test('late success stays locked until a fresh read and never restarts twice', async () => {
      await renderer.edit('New name');
      await renderer.save();
      assert.equal(writes.length, 1);
      assert.equal(writes[0]!.input.expected.machineName, config.machineName);
      assert.equal(writes[0]!.input.restart, true);
      const saved = { ...config, machineName: 'New name' };
      currentConfig = { ...saved, reflect: true };
      const before = reads;
      await renderer.change(offline);
      await renderer.change(live);
      assert.equal(renderer.view.busy, true);
      assert.equal(renderer.view.writable, false);
      await renderer.save();
      assert.equal(writes.length, 1);
      await renderer.active(false);
      await renderer.settle(() => writes[0]!.resolve({ computerId, config: saved, restarting: true }));
      assert.equal(reads, before, 'finishing a save never starts a hidden-page read');
      assert.equal(renderer.view.checkingSave, true);
      assert.match(renderer.view.error, /Check saved settings/);
      assert.equal(renderer.view.writable, false);
      await renderer.active(true);
      assert.equal(reads, before + 1);
      assert.equal(renderer.view.loaded?.base.machineName, 'New name');
      assert.equal(renderer.view.loaded?.server.config.reflect, true, 'read current state, not the late reply');
      assert.equal(renderer.view.dirty, false);
      assert.equal(renderer.view.restarting, false);
      assert.match(renderer.view.notice, /saved.*restart could not be confirmed/i);
      assert.equal(writes.length, 1);
    });

    await t.test('lost reply and unavailable read keep the draft locked until read-back', async () => {
      await renderer.edit('Saved without a reply');
      await renderer.save();
      currentConfig = { ...currentConfig, machineName: 'Saved without a reply' };
      await renderer.change(offline);
      await renderer.change(live);
      readError = 'No settings reply';
      await renderer.settle(() => writes[1]!.reject(Error('Save reply lost')));
      assert.equal(renderer.view.checkingSave, true);
      assert.equal(renderer.view.writable, false);
      assert.equal(renderer.machineName(), 'Saved without a reply');
      assert.match(renderer.view.error, /Check saved settings/);
      await renderer.save();
      assert.equal(writes.length, 2);
      readError = undefined;
      await renderer.reload();
      assert.equal(renderer.view.checkingSave, false);
      assert.equal(renderer.view.dirty, false);
      assert.match(renderer.view.notice, /saved.*restart could not be confirmed/i);
      assert.equal(writes.length, 2);
    });

    await t.test('failed save keeps the original base and draft', async () => {
      await renderer.edit('Keep this draft');
      await renderer.save();
      await renderer.settle(() => writes[2]!.reject(Error('Computer settings changed on another device.')));
      assert.equal(renderer.view.checkingSave, false);
      assert.equal(renderer.view.dirty, true);
      assert.equal(renderer.machineName(), 'Keep this draft');
      assert.equal(renderer.view.loaded?.base.machineName, 'Saved without a reply');
      assert.match(renderer.view.error, /changed on another device/);
      assert.equal(writes.length, 3);
    });

    await t.test('a prior owner’s save cannot replace fresh state or settle the new owner’s save', async () => {
      await renderer.save();
      const other = { ...live, account: { ...account, id: 'different-owner' } };
      currentConfig = { ...config, machineName: 'Other owner’s computer' };
      await renderer.change(other);
      assert.equal(renderer.machineName(), currentConfig.machineName);
      assert.equal(renderer.view.busy, false);
      await renderer.edit('Other owner’s draft');
      await renderer.save();
      await renderer.settle(() => writes[3]!.resolve({ computerId, config: { ...config, machineName: 'Prior owner’s result' }, restarting: true }));
      assert.equal(renderer.view.busy, true);
      assert.equal(renderer.machineName(), 'Other owner’s draft');
      assert.equal(renderer.view.notice, '');
      currentConfig = { ...currentConfig, machineName: 'Other owner’s draft' };
      await renderer.settle(() => writes[4]!.resolve({ computerId, config: currentConfig, restarting: false, needsRestart: false }));
      assert.equal(renderer.view.busy, false);
      assert.equal(renderer.view.dirty, false);
      assert.equal(writes.length, 5);
    });
  } finally { await renderer.close(); }
});
