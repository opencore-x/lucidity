import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLucidHarness } from '@lucidity/runtime';
import { loadConfig } from '../config.js';
import { createVault } from '../vault.js';
import { loadAskContext } from './context.js';

for (const available of [true, false]) {
  test(`phone chat ${available ? 'carries the corrected journal date into the model prompt' : 'still works when the journal API fails'}`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'lucid-journal-context-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      JSON.stringify({ apiKey: 'luc_test', apiUrl: 'http://journal.test' }),
      { mode: 0o600 },
    );
    const config = loadConfig(configPath);
    const paths: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path === '/api/users/me') return Response.json({ name: 'Ankit' });
      if (path === '/api/tasks/today') return Response.json([]);
      if (path === '/api/journal/storage')
        return Response.json({ mode: 'server' });
      if (!available)
        return Response.json({ error: 'Unavailable' }, { status: 503 });
      if (path === '/api/journal/days')
        return Response.json([{ localDate: '2026-07-31' }]);
      assert.equal(path, '/api/journal/days/2026-07-31');
      return Response.json({
        localDate: '2026-07-31',
        segments: [
          {
            capturedAt: '2026-07-31T12:00:00Z',
            transcript: 'Went to JackWare.',
            correctedTranscript: 'Today I went to Jaquar and met the team.',
          },
        ],
      });
    });
    const prompt = 'When did I visit Jaquar?';
    config.capabilities = { ...config.capabilities, memory: true };
    const context = await loadAskContext(config, createVault(dir), prompt, undefined, async query => {
      assert.equal(query, prompt);
      return JSON.stringify({ memories: [{ text: 'Use local dates.' }] });
    });
    assert.match(context.memory!, /Use local dates/);
    assert.ok(paths.includes('/api/journal/days'));
    assert.equal(context.user.name, 'Ankit');
    if (available) {
      const harness = createLucidHarness({
        persona: 'Test persona',
        executor: {
          name: 'test',
          run: async (input) => {
            assert.match(input.userPrompt, /2026-07-31/);
            assert.match(input.userPrompt, /Today I went to Jaquar/);
            assert.doesNotMatch(input.userPrompt, /JackWare/);
            assert.doesNotMatch(input.systemPrompt!, /2026-07-31/);
            return { text: '31 July', costUsd: 0 };
          },
        },
      });
      await harness.ask({ ...context, prompt });
    } else {
      assert.equal(context.journal, undefined);
    }
  });
}
