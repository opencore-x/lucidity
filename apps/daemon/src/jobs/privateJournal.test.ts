import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { openNodeJournalVault } from '@lucidity/notes';
import { loadConfig } from '../config.js';
import { createVault } from '../vault.js';
import { loadAskContext } from '../room/context.js';
import { runExtraction } from './extraction.js';

test('private extraction and recall keep transcripts, observations and pending suggestions out of hosted requests', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-private-extraction-'));
  const root = join(dir, 'vault'),
    cache = join(dir, 'cache');
  await mkdir(root);
  const previousCache = process.env.LUCIDITY_JOURNAL_CACHE_DIR;
  process.env.LUCIDITY_JOURNAL_CACHE_DIR = cache;
  t.after(async () => {
    if (previousCache === undefined)
      delete process.env.LUCIDITY_JOURNAL_CACHE_DIR;
    else process.env.LUCIDITY_JOURNAL_CACHE_DIR = previousCache;
    await rm(dir, { recursive: true, force: true });
  });
  const owner = uuidv7(),
    migrationId = uuidv7();
  const receipt = createHash('sha256').update('[]').digest('hex');
  const vault = await openNodeJournalVault(root, owner, {
    uuid: uuidv7,
    cacheRoot: cache,
  });
  await vault.activate(migrationId, 'a'.repeat(64), receipt);
  await vault.capture({
    id: uuidv7(),
    localDate: '2026-09-18',
    capturedAt: new Date('2026-09-18T10:00:00Z'),
    transcript: 'PRIVATE_SENTINEL I will book the Kyoto hotel.',
    source: 'typed',
  });
  const configPath = join(dir, 'config.json');
  await writeFile(
    configPath,
    JSON.stringify({
      apiKey: 'luc_synthetic',
      apiUrl: 'http://private-journal.test',
      notesPath: root,
    }),
  );
  const config = loadConfig(configPath);
  const paths: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      assert.equal(
        options?.body,
        undefined,
        'No private content is uploaded during extraction or context assembly',
      );
      assert.ok(!url.href.includes('PRIVATE_SENTINEL'));
      if (url.pathname === '/api/journal/storage')
        return Response.json({
          userId: owner,
          mode: 'private',
          migrationId,
          vaultReceipt: receipt,
        });
      if (
        url.pathname === '/api/projects' ||
        url.pathname === '/api/connections' ||
        url.pathname === '/api/tasks/today'
      )
        return Response.json([]);
      if (url.pathname === '/api/tasks') return Response.json({ tasks: [] });
      if (url.pathname === '/api/users/me')
        return Response.json({ name: 'Synthetic owner' });
      throw new Error('Unexpected hosted content path: ' + url.pathname);
    },
  );
  let modelCalls = 0;
  const result = await runExtraction(config, {
    name: 'synthetic',
    run: async (input) => {
      modelCalls++;
      assert.ok(input.userPrompt.includes('PRIVATE_SENTINEL'));
      return {
        text: JSON.stringify({
          observations: [
            {
              kind: 'commitment',
              label: 'Book the Kyoto hotel',
              quote: 'I will book the Kyoto hotel.',
              confidence: 0.9,
            },
          ],
        }),
      };
    },
  });
  assert.match(result.text, /1 observation/);
  await vault.refresh();
  assert.equal((await vault.proposals()).length, 1);
  await runExtraction(config, {
    name: 'unused',
    run: async () => {
      throw Error('Should not re-extract');
    },
  });
  assert.equal(modelCalls, 1);
  const context = await loadAskContext(
    config,
    createVault(join(dir, 'memory')),
    'Kyoto',
  );
  assert.ok(context.journal?.includes('PRIVATE_SENTINEL'));
  assert.ok(!context.notes?.includes('Journal/Records'));
  assert.ok(
    paths.every(
      (path) =>
        !path.startsWith('/api/journal/') || path === '/api/journal/storage',
    ),
  );
});
