import assert from 'node:assert/strict';
import test from 'node:test';
import { settingsFixture } from '../../apps/desktop/renderer/offlineDesktop.fixture.js';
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

test('Settings scopes dirty drafts and pending reads across reconnects and identity changes', async () => {
  type Result = { computerId: string; config: typeof config };
  let reads = 0;
  let release: ((result: Result) => void) | undefined;
  let hold = false;
  const renderer = await settingsFixture(live, async () => {
    reads++;
    return hold ? new Promise<Result>(resolve => { release = resolve; }) : { computerId, config };
  });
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
  } finally { await renderer.close(); }
});
