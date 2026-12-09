import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readdir,
  readFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { openNodeJournalVault } from '@lucidity/notes';
import type { ExecutorRunInput } from '@lucidity/runtime';
import { loadConfig } from '../config.js';
import { runWeeklyReview } from './weeklyReview.js';

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const localDate = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

async function setUp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-weekly-review-'));
  const root = join(dir, 'vault');
  const cache = join(dir, 'cache');
  await mkdir(root);
  const previousCache = process.env.LUCIDITY_JOURNAL_CACHE_DIR;
  process.env.LUCIDITY_JOURNAL_CACHE_DIR = cache;
  t.after(async () => {
    if (previousCache === undefined)
      delete process.env.LUCIDITY_JOURNAL_CACHE_DIR;
    else process.env.LUCIDITY_JOURNAL_CACHE_DIR = previousCache;
    await rm(dir, { recursive: true, force: true });
  });
  const owner = uuidv7();
  const migrationId = uuidv7();
  const receipt = createHash('sha256').update('[]').digest('hex');
  const vault = await openNodeJournalVault(root, owner, {
    uuid: uuidv7,
    cacheRoot: cache,
  });
  await vault.activate(migrationId, 'a'.repeat(64), receipt);
  for (const [age, transcript] of [
    [1, 'Walked to the tile showroom, the quote came back high.'],
    [30, 'OLD_ENTRY from last month.'],
  ] as const)
    await vault.capture({
      id: uuidv7(),
      localDate: localDate(daysAgo(age)),
      capturedAt: daysAgo(age),
      transcript,
      source: 'typed',
    });
  const configPath = join(dir, 'config.json');
  const sessions = join(dir, 'memory', 'sessions');
  await writeFile(
    configPath,
    JSON.stringify({
      apiKey: 'luc_synthetic',
      apiUrl: 'http://weekly-review.test',
      notesPath: root,
      vaultPath: join(dir, 'memory'),
    }),
  );
  const config = loadConfig(configPath);
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(options?.body, undefined, 'the review uploads nothing');
      if (url.pathname === '/api/journal/storage')
        return Response.json({
          userId: owner,
          mode: 'private',
          migrationId,
          vaultReceipt: receipt,
        });
      if (url.pathname === '/api/tasks/week') return Response.json([]);
      if (url.pathname === '/api/tasks/stats')
        return Response.json({
          total: 0,
          pending: 0,
          inProgress: 0,
          completed: 0,
          blocked: 0,
          deferred: 0,
          overdue: 0,
        });
      if (url.pathname === '/api/users/me')
        return Response.json({ name: 'Synthetic owner' });
      if (url.pathname === '/api/goals') return Response.json({ goals: [] });
      throw new Error('Unexpected hosted path: ' + url.pathname);
    },
  );

  const prompts: ExecutorRunInput[] = [];
  const run = () =>
    runWeeklyReview(
      config,
      {
        name: 'synthetic',
        run: async (input) => {
          prompts.push(input);
          return { text: 'The showroom quote came back high.' };
        },
      },
      { name: 'stdout', deliver: async () => {} },
    );
  return { config, prompts, run, sessions };
}

test('the weekly review reads the past week of a private journal', async (t) => {
  const { prompts, run, sessions } = await setUp(t);
  const result = await run();

  assert.equal(prompts.length, 1);
  const prompt = prompts[0]!;
  // Never a task: the task list is empty.
  assert.ok(prompt.userPrompt.includes('tile showroom'));
  assert.ok(!prompt.userPrompt.includes('OLD_ENTRY'));
  assert.equal(prompt.noTools, true);
  assert.equal(result.text, 'The showroom quote came back high.');
  const [log] = await readdir(sessions);
  assert.match(await readFile(join(sessions, log!), 'utf8'), /showroom quote/);
});

test('an unavailable journal vault leaves the review to the tasks', async (t) => {
  const { config, prompts, run } = await setUp(t);
  config.notesPath = undefined;
  const errors: string[] = [];
  t.mock.method(console, 'error', (message: string) => errors.push(message));
  await run();

  assert.ok(!prompts[0]!.userPrompt.includes('tile showroom'));
  assert.ok(!prompts[0]!.userPrompt.includes('journal'));
  assert.ok(
    errors.some((message) => message.includes('writing without the journal')),
  );
});
