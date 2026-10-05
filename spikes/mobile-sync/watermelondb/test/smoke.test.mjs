import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PilotBackend } from '../src/backend.mjs';
import { openClient, create, rows, sync, close } from '../src/client.mjs';
import { seed, task } from '../src/fixtures.mjs';
test('actual SQLite SDK pulls Postgres, saves offline and uploads', async () => {
  const backend = new PilotBackend(); const root = mkdtempSync(join(tmpdir(), 'wm-smoke-'));
  let client;
  try {
    await backend.init(); await backend.reset(); await seed(backend, 1000);
    const port = await backend.listen(0);
    client = openClient(root); client.endpoint = `http://127.0.0.1:${port}`;
    await sync(client); assert.equal((await rows(client)).length, 1000);
    await create(client, 'tasks', task('offline-one')); await sync(client);
    assert.equal((await backend.pool.query("SELECT count(*)::int AS count FROM records WHERE collection='tasks'")).rows[0].count, 1001);
  } finally { if (client) close(client); await backend.stop(); rmSync(root, { recursive: true, force: true }); }
});
