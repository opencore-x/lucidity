import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputerSettingsService, type ComputerSettingsState } from './computerSettings.js';
import type { WorkbenchConnection } from './workbench.js';
import { DEFAULT_MODEL_LOADOUTS, type DaemonConfigView, type HarnessRequestInput, type HarnessResponse } from '@lucidity/shared';

function fixture() {
  let config: DaemonConfigView = {
    chatProvider: 'claude', codeProvider: 'codex', chatModel: 'default', codeModel: 'default',
    chatEffort: 'auto', codeEffort: 'high', reflect: true, allowInPlace: true,
    briefingTime: '08:00', weeklyReview: true, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
    delivery: 'stdout', machineName: 'Studio', timezone: null,
    capabilities: { tasks: true, memory: true, connected: true, automations: true }, agentMode: 'off',
    apiUrl: 'https://fixture.invalid', chatPort: 3333, shellCwd: '/fixture', vaultPath: '/fixture/memory',
    notesPath: null, workspaceRoot: null, repos: [], repoRoots: [], hasOauthToken: true,
  };
  const calls: HarnessRequestInput[] = [];
  let beforeReply: (() => void) | undefined;
  let error: string | undefined;
  let dropLoadouts = false;
  const connection = { view: { auth: 'signed-in', account: { id: 'account' }, connected: true, workReady: true, signInRequired: false,
    presence: { daemonConnected: true, readOnly: false, computer: { id: 'computer' } } },
    client: { async request(input: HarnessRequestInput) {
      calls.push(input);
      if (input.kind === 'setConfig') {
        const patch = { ...input.patch };
        if (dropLoadouts) delete patch.modelLoadouts;
        config = { ...config, ...patch, capabilities: { ...config.capabilities, ...patch.capabilities } };
      }
      beforeReply?.();
      if (input.kind === 'provider-accounts') return { requestId: input.id, kind: 'provider-accounts', accounts: { revision: 0, accounts: [], routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] }, logins: [], secret: 'must-not-leave-main' } };
      if (input.kind === 'models') return { requestId: input.id, kind: 'models', provider: input.provider, models: [{ id: 'discovered', label: 'Discovered model', efforts: ['high'] }] };
      return { requestId: input.id, kind: 'config', config: { ...config, apiKey: 'must-not-leave-main' }, error,
        ...(input.kind === 'setConfig' ? { needsRestart: input.restart, restarting: input.restart } : {}) } as HarnessResponse;
    } },
  };
  return { calls, connection, service: new ComputerSettingsService(connection as unknown as WorkbenchConnection),
    dropLoadouts() { dropLoadouts = true; },
    get config() { return structuredClone(config); }, change: (patch: Partial<DaemonConfigView>) => { config = { ...config, ...patch }; },
    beforeReply: (fn: () => void) => { beforeReply = fn; }, fail: (message: string) => { error = message; } };
}

test('reads the redacted shared config without a repository or controller', async () => {
  const f = fixture(); f.connection.view.presence.readOnly = true;
  const result = await f.service.call('computerSettings') as ComputerSettingsState;
  assert.equal(result.config.machineName, 'Studio'); assert.equal(result.computerId, 'computer');
  assert.equal('apiKey' in result.config, false);
  assert.deepEqual(f.calls.map(c => c.kind), ['getConfig']);
});

test('a missing host read may use the relay, but an explicit local denial stops the read', async () => {
  const f = fixture();
  let status: 'unavailable' | 'denied' = 'unavailable';
  const localRequests: string[] = [];
  const service = new ComputerSettingsService(f.connection as unknown as WorkbenchConnection, {
    async read(request) { localRequests.push(request.kind); return { status }; },
  });
  await service.call('computerSettings');
  status = 'denied';
  await assert.rejects(service.call('computerSettings'), /could not be verified/);
  assert.deepEqual(localRequests, ['getConfig', 'getConfig']);
  assert.deepEqual(f.calls.map(c => c.kind), ['getConfig']);
  await service.call('saveComputerSettings', {
    computerId: 'computer', expected: f.config, patch: { reflect: false }, restart: false,
  });
  assert.deepEqual(localRequests, ['getConfig', 'getConfig']);
  assert.deepEqual(f.calls.map(c => c.kind), ['getConfig', 'getConfig', 'setConfig']);
});

test('account management requires control and redacts host-only response fields', async () => {
  const f = fixture(); f.connection.view.presence.readOnly = true;
  const result = await f.service.call('providerAccounts', { computerId: 'computer', command: { action: 'list' } }) as Record<string, unknown>;
  assert.equal('secret' in result, false);
  await assert.rejects(f.service.call('providerAccounts', { computerId: 'computer', command: { action: 'login', provider: 'codex', accountId: 'current' } }), /action was not sent/i);
  assert.equal(f.calls.length, 1);
  f.connection.view.presence.readOnly = false;
  f.beforeReply(() => { f.connection.view.account.id = 'different-user'; });
  await assert.rejects(f.service.call('providerAccounts', { computerId: 'computer', command: { action: 'list' } }), /connection changed/i);
});

test('sends only edited fields and preserves unrelated changes made on the phone', async () => {
  const f = fixture(), expected = f.config;
  f.change({ machineName: 'From phone' });
  const result = await f.service.call('saveComputerSettings', { computerId: 'computer', expected,
    patch: { reflect: false, capabilities: { tasks: false } }, restart: true }) as ComputerSettingsState;
  assert.equal(result.config.machineName, 'From phone'); assert.equal(result.config.capabilities.memory, true);
  assert.equal(result.config.reflect, false); assert.equal(result.restarting, true);
  const write = f.calls.find(c => c.kind === 'setConfig');
  assert.deepEqual(write && 'patch' in write && write.patch, { reflect: false, capabilities: { tasks: false } });
});

test('retains restart semantics and accepts a previously automatic timezone', async () => {
  const f = fixture();
  await f.service.call('saveComputerSettings', { computerId: 'computer', expected: f.config, patch: { timezone: 'Asia/Kolkata' }, restart: true });
  assert.equal(f.config.timezone, 'Asia/Kolkata');
  const result = await f.service.call('saveComputerSettings', { computerId: 'computer', expected: f.config, patch: { reflect: false }, restart: false }) as ComputerSettingsState;
  assert.equal(result.restarting, false);
});

test('refuses changed fields instead of replacing newer settings', async () => {
  const f = fixture(), expected = f.config;
  f.change({ codeEffort: 'low' });
  await assert.rejects(f.service.call('saveComputerSettings', { computerId: 'computer', expected, patch: { codeEffort: 'medium' }, restart: false }), /another device/);
  assert.equal(f.calls.some(c => c.kind === 'setConfig'), false);
});

test('rejects observer writes, secrets, invalid times and mismatched computers', async () => {
  const f = fixture(), input = { computerId: 'computer', expected: f.config, patch: { reflect: false }, restart: false };
  f.connection.view.presence.readOnly = true;
  await assert.rejects(f.service.call('saveComputerSettings', input), /action was not sent/);
  f.connection.view.presence.readOnly = false;
  await assert.rejects(f.service.call('saveComputerSettings', { ...input, patch: { apiKey: 'not-allowed' } }));
  await assert.rejects(f.service.call('saveComputerSettings', { ...input, patch: { briefingTime: '25:00' } }));
  await assert.rejects(f.service.call('saveComputerSettings', { ...input, computerId: 'another' }), /computer changed/);
  assert.deepEqual(f.calls, []);
});

test('rechecks controller ownership between the fresh read and write', async () => {
  const f = fixture(); f.beforeReply(() => { f.connection.view.presence.readOnly = true; });
  await assert.rejects(f.service.call('saveComputerSettings', { computerId: 'computer', expected: f.config, patch: { reflect: false }, restart: false }), /action was not sent/);
  assert.deepEqual(f.calls.map(c => c.kind), ['getConfig']);
});

test('rejects offline, incompatible, revoked, failed and stale-account reads', async () => {
  const f = fixture(); f.connection.view.connected = false;
  await assert.rejects(f.service.call('computerSettings'), /offline/);
  f.connection.view.connected = true; f.connection.view.workReady = false;
  await assert.rejects(f.service.call('computerSettings'), /Update Lucidity/);
  f.connection.view.workReady = true; f.connection.view.signInRequired = true;
  await assert.rejects(f.service.call('computerSettings'), /Sign in/);
  assert.equal(f.calls.length, 0);
  f.connection.view.signInRequired = false; f.fail('Config unavailable');
  await assert.rejects(f.service.call('computerSettings'), /Config unavailable/);
  f.beforeReply(() => { f.connection.view.account.id = 'another-account'; });
  await assert.rejects(f.service.call('computerSettings'), /connection changed/);
});

test('discovers provider models without requiring an open conversation', async () => {
  const f = fixture(); f.connection.view.presence.readOnly = true;
  const models = await f.service.call('computerModels', { computerId: 'computer', provider: 'codex' });
  assert.deepEqual(models, [{ id: 'discovered', label: 'Discovered model', efforts: ['high'] }]);
});

test('round-trips loadout writes and detects stale or silently dropped changes', async () => {
  const f = fixture();
  f.change({ modelLoadouts: DEFAULT_MODEL_LOADOUTS });
  const expected = f.config;
  const modelLoadouts = { ...DEFAULT_MODEL_LOADOUTS, code: [...DEFAULT_MODEL_LOADOUTS.code].reverse() };
  const args = { computerId: 'computer', expected, patch: { modelLoadouts }, restart: false };
  f.dropLoadouts();
  await assert.rejects(f.service.call('saveComputerSettings', args), /loadout was not saved/);
  f.change({ modelLoadouts });
  await assert.rejects(f.service.call('saveComputerSettings', args), /another device/);

  const current = fixture();
  current.change({ modelLoadouts: DEFAULT_MODEL_LOADOUTS });
  const result = await current.service.call('saveComputerSettings', args) as ComputerSettingsState;
  assert.deepEqual(result.config.modelLoadouts, modelLoadouts);
});
