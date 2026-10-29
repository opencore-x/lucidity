import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { DaemonConfig } from '../config.js';
import { runBriefing } from './briefing.js';

test('a one-shot briefing logs delivery but never learns facts from its generated text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-briefing-once-'));
  const api = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url === '/api/users/me' ? { name: 'Test' } : []));
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  try {
    const config = { apiUrl: `http://127.0.0.1:${(api.address() as { port: number }).port}`, apiKey: 'fixture', vaultPath: dir, reflect: true } as DaemonConfig;
    let calls = 0;
    const result = await runBriefing(config, { name: 'fixture', run: async () => ({ text: ++calls === 1 ? 'Briefing answer' : '- Learned preference' }) },
      { name: 'fixture', deliver: async () => { throw new Error('Delivery unavailable'); } });
    assert.equal(result.deliveryError, 'Delivery unavailable');
    const files = readdirSync(join(dir, 'sessions'));
    assert.equal(files.length, 1);
    const log = readFileSync(join(dir, 'sessions', files[0]!), 'utf8');
    assert.match(log, /fixture \(failed\)/);
    assert.doesNotMatch(log, /Learned preference/);
    assert.equal(calls, 1);
    assert.equal(result.factsLearned, 0);
    assert.match(log, /Briefing answer/);
  } finally { api.closeAllConnections(); await new Promise<void>((resolve) => api.close(() => resolve())); rmSync(dir, { recursive: true, force: true }); }
});
