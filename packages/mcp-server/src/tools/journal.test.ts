import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { openNodeJournalVault } from '@lucidity/notes';

test('MCP searches and reads private files locally, and never falls back to hosted history', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-private-mcp-'));
  const root = join(dir, 'vault');
  await mkdir(root);
  const environment = {
    LUCIDITY_API_KEY: 'luc_synthetic',
    LUCIDITY_API_URL: 'http://private-journal.test',
    LUCIDITY_NOTES_PATH: root,
    LUCIDITY_JOURNAL_CACHE_DIR: join(dir, 'cache'),
  };
  const previous = Object.fromEntries(
    Object.keys(environment).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, environment);
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });
  let next = 1;
  const uuid = () =>
    `0199628e-e4d0-7000-8000-${String(next++).padStart(12, '0')}`;
  const owner = uuid(),
    migrationId = uuid();
  const receipt = createHash('sha256').update('[]').digest('hex');
  const vault = await openNodeJournalVault(root, owner, { uuid });
  await vault.activate(migrationId, 'a'.repeat(64), receipt);
  const saved = await vault.capture({
    id: uuid(),
    localDate: '2026-09-18',
    capturedAt: new Date('2026-09-18T10:00:00Z'),
    transcript: 'PRIVATE_MCP_SENTINEL a quiet Kyoto morning',
    source: 'typed',
  });
  await vault.correct(
    saved.id,
    'PRIVATE_MCP_SENTINEL a quiet Osaka morning',
    saved.revisions,
  );
  let mode = 'private',
    calls = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, options?: RequestInit) => {
      calls++;
      assert.equal(new URL(String(input)).pathname, '/api/journal/storage');
      assert.equal(options?.body, undefined);
      return Response.json({
        userId: owner,
        mode,
        migrationId,
        vaultReceipt: receipt,
      });
    },
  );
  const { registerJournalTools } = await import('./journal.js');
  const handlers = new Map<
    string,
    (
      input: Record<string, unknown>,
    ) => Promise<{ isError?: boolean; content: { text: string }[] }>
  >();
  registerJournalTools({
    tool: (name: string, ...args: unknown[]) => {
      handlers.set(
        name,
        args.at(-1) as typeof handlers extends Map<string, infer T> ? T : never,
      );
    },
  } as unknown as McpServer);
  const search = handlers.get('search_journal')!,
    read = handlers.get('read_journal_day')!;
  const hits = await search({ query: 'PRIVATE_MCP_SENTINEL' });
  assert.match(hits.content[0]!.text, /Osaka/);
  assert.doesNotMatch(hits.content[0]!.text, /Kyoto/);
  assert.match((await read({ date: '2026-09-18' })).content[0]!.text, /Osaka/);
  mode = 'migrating';
  assert.equal((await search({ query: 'PRIVATE_MCP_SENTINEL' })).isError, true);
  mode = 'private';
  delete process.env.LUCIDITY_NOTES_PATH;
  const unavailable = await read({ date: '2026-09-18' });
  assert.equal(unavailable.isError, true);
  assert.doesNotMatch(unavailable.content[0]!.text, /PRIVATE_MCP_SENTINEL/);
  assert.equal(calls, 4, 'Only routing metadata crossed HTTP');
});
