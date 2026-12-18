// Run from apps/daemon with node --import tsx --test --test-force-exit ../../scripts/relay-registration.test.mjs
// Cross-package release check. Everything uses loopback and a disposable account.
// Only authentication, pairing storage, installer commands, supervisor status
// and optional provider services are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRoomHandler } from '../apps/api/src/room/index.ts';
import { createUpdateHandler, updateWorkState } from '../apps/api/src/room/updates.ts';
import { startRoomClient } from '../apps/daemon/src/room/client.ts';
import { TurnLogStore } from '../apps/daemon/src/turnLog.ts';
import { RoomClient } from '../packages/shared/src/roomClient.ts';

const { ComputerSetup } = createRequire(import.meta.url)('../apps/desktop/src/computerSetup.ts');
const requireApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Hono } = requireApi('hono');
const { serve } = requireApi('@hono/node-server');
const { createNodeWebSocket } = requireApi('@hono/node-ws');
const { WebSocket } = requireApi('ws');
const { uuidv7 } = requireApi('uuidv7');

async function until(check, description) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await delay(10);
  }
  assert.fail(description);
}

test('fresh desktop pairing and live automatic sends across daemon replacement and rollback', { timeout: 30000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'relay-registration-'));
  const account = randomUUID(), id = randomUUID(), pairedAt = new Date().toISOString();
  const key = 'luc_pc_fixture', desktopKey = 'desktop-fixture';
  const auth = async c => [key, desktopKey].includes(c.req.header('Authorization')?.slice(7)) ? { id: account } : null;
  let paired = false, installed = false;
  const computers = {
    get: async () => paired ? { id, pairedAt, name: 'Fixture', lastSeenAt: pairedAt } : null,
    observe: async (user, device) => {
      assert.equal(user, account);
      assert.equal(device, id);
      assert.ok(installed);
      return computers.get();
    },
  };
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  app.get('/api/room', createRoomHandler(upgradeWebSocket, auth, computers));
  app.get('/api/computer-updates', createUpdateHandler(upgradeWebSocket, auth, computers));
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  injectWebSocket(server);
  await once(server, 'listening');
  const apiUrl = 'http://127.0.0.1:' + server.address().port;
  const clients = ['desktop', 'legacy'].map(deviceId => new RoomClient({
    deviceId, url: apiUrl + '/api/room', automaticControl: true, release: 'fixture-v1',
    requestId: uuidv7, requestTimeoutMs: 3000,
    socket(url) {
      const address = new URL(url);
      if (deviceId === 'legacy') address.searchParams.delete('features');
      return new WebSocket(address, { headers: { Authorization: 'Bearer ' + desktopKey } });
    },
  }));
  const [desktop, legacy] = clients;
  const turnLogs = new TurnLogStore({ dir: join(root, 'turns') });
  const prompts = [];
  let daemon, supervisor, ready = false;
  t.after(async () => {
    for (const client of clients) client.close();
    supervisor?.terminate();
    daemon?.stop();
    await daemon?.drain();
    turnLogs.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  for (const client of clients) client.start();
  await until(() => clients.every(c => c.presence?.computer === null), 'fresh unpaired presence');

  async function launch(version, full) {
    if (daemon) {
      daemon.stop();
      await daemon.drain();
      await until(() => clients.every(c => !c.presence?.daemonConnected), 'offline between versions');
    }
    daemon = startRoomClient({
      computerId: id, turnLogs, logger: line => { if (line.includes('error')) t.diagnostic(line); }, capturesDir: join(root, 'captures'),
      config: { apiKey: key, apiUrl, machineName: 'Fixture', repos: [], repoRoots: [],
        vaultPath: root, notesPath: root, capabilities: { tasks: false, memory: false } },
      vault: { readMemoryFacts: () => [] },
      harness: { ask: async ({ prompt }) => { prompts.push(prompt); return { text: 'received' }; } },
      updateReadiness: { managed: true, version, changed: value => { ready = value; } },
      ...(full ? {
        attachments: {}, videos: { available: true }, speech: { view: () => ({ available: true }) },
        modelLoadouts: true, models: async () => [], providerAccounts: {}, accountUsage: {}, usage: {},
        commands: {}, mcpStatus: {}, controls: { end() {} }, codeHandler: {}, progressChecks: {},
        workspaces: { subscribe: () => () => {} }, workspaceIO: {}, recallService: {},
        cloneHandler: {}, cloneRepository: {}, attention: {}, getConfig: {}, automations: {}, setConfig: {},
      } : {}),
    });
    await until(() => ready && clients.every(c => c.presence?.runtime?.appVersion === version), 'registered route ' + version);
    supervisor.send(JSON.stringify({ type: 'update_status', protocol: 1,
      status: { protocol: 1, installedVersion: version, phase: 'current', required: false },
      devices: ['desktop', 'legacy'].map(deviceId => ({ deviceId, releaseId: 'fixture-v1', state: 'ready', protocol: 1 })),
    }));
    await until(() => updateWorkState(account, id, 'desktop', 'fixture-v1', 1) === 'ready', 'managed admission');
    assert.equal(desktop.presence.runtime.features.length > 64, full);
    assert.ok(legacy.presence.runtime.features.length <= 64);
    assert.ok(legacy.presence.runtime.features.includes('ask'));
  }

  const setup = new ComputerSetup({
    apiUrl, credential: () => desktopKey, readyTimeoutMs: 5000,
    view: () => ({ auth: 'signed-in', account: { id: account }, connected: desktop.connected,
      presence: desktop.presence, workReady: updateWorkState(account, id, 'desktop', 'fixture-v1', 1) === 'ready' }),
    local: { identity: async () => installed ? { id, owner: account } : {}, pendingOwner: async () => account },
    fetch: async (url, init) => {
      if (init.method === 'POST') {
        assert.equal(url.pathname, '/api/computer-setup/switch');
        assert.equal(paired, false);
        paired = true;
      }
      return Response.json(paired ? { computerId: id, pairedAt } : {});
    },
    setup: { state: async () => ({ available: true, running: false }),
      withSession: work => work(async route => {
        if (route === 'begin') return { code: 'A'.repeat(24) };
        if (route === 'poll') return { status: 'pending' };
        if (route === 'finish') installed = paired;
        if (route === 'start-background') {
          supervisor = new WebSocket(apiUrl.replace('http:', 'ws:') + '/api/computer-updates?role=supervisor&protocol=1&device=' + id,
            { headers: { Authorization: 'Bearer ' + key } });
          await once(supervisor, 'open');
          await launch('0.16.0', true);
        }
        return { ok: true };
      }) },
    refresh: async () => {},
  });
  const result = await setup.start();
  assert.equal(result.message, undefined);
  assert.ok(installed && ready);
  const expected = [];
  for (const version of ['0.16.0', '0.17.0', '0.15.0']) {
    if (version !== '0.16.0') await launch(version, version !== '0.15.0');
    for (const client of clients) {
      const prompt = version + '-' + expected.length;
      expected.push(prompt);
      const reply = await client.request({ id: uuidv7(), kind: 'ask', prompt });
      assert.equal(reply.text, 'received');
    }
  }
  assert.deepEqual(prompts, expected);
});
