import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DaemonConfig } from '../config.js';
import { createChatServer } from '../chat/server.js';
import { AutomationStore } from './store.js';
import { AutomationService } from './service.js';

test('loopback automation gateway requires authentication and validates every command', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-auto-http-'));
  const automations = new AutomationService({
    store: new AutomationStore(join(dir, 'jobs')),
    validateRepo: () => {},
    saveGuidance: async () => {},
    execute: async () => ({ summary: 'done' }),
    connections: () => ({ figma: false, pinterest: false }),
    scheduledWork: () => true,
  });
  const server = createChatServer({
    config: { vaultPath: join(dir, 'vault') } as DaemonConfig,
    token: 'local-token',
    executor: {
      name: 'unused',
      async run() {
        throw new Error('No inference expected');
      },
    },
    automations,
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await automations.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/automations`;
  const call = (body: unknown, token?: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal((await call({ kind: 'getAutomations' })).status, 401);
  const read = await call({ kind: 'getAutomations' }, 'local-token');
  assert.equal(read.status, 200);
  assert.deepEqual(((await read.json()) as { jobs: unknown[] }).jobs, []);
  assert.equal(
    (
      await call(
        {
          kind: 'automation',
          command: { action: 'save', input: { repoId: '../' } },
        },
        'local-token',
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await call(
        { kind: 'code', repoId: 'any', prompt: 'execute shell' },
        'local-token',
      )
    ).status,
    400,
  );
  assert.equal(automations.snapshot().jobs.length, 0);
});
