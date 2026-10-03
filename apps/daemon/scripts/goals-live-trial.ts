/** Explicit local smoke trial. Uses the configured subscription model with synthetic sources. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ClaudeAgentExecutor,
  CodexExecutor,
  type AgentExecutor,
  type ApiClient,
  type ExecutorRunInput,
} from '@lucidity/runtime';
import { GoalsSnapshotSchema, type GoalDetail } from '@lucidity/shared';
import { runGoalTracking } from '../src/jobs/goals.js';
import { createGoalNotes } from '../src/goals/notes.js';

if (process.env.RUN_GOALS_LIVE_TRIAL !== '1')
  throw new Error(
    'Set RUN_GOALS_LIVE_TRIAL=1 to explicitly run the configured model.',
  );
const url = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !url.pathname.endsWith('_goals_live_test')
)
  throw new Error(
    'Use a disposable local database ending in _goals_live_test. It will be reset.',
  );

const { setTestEnv, resetDatabase, as, ALICE } =
  await import('../../api/src/test/harness.js');
setTestEnv();
const { db } = await import('../../api/src/lib/db.js');
await resetDatabase(
  db as unknown as { execute: (query: string) => Promise<unknown> },
);
const { createApp } = await import('../../api/src/app.js');
const request = as(createApp().app, ALICE);
const api: ApiClient = {
  async request<T>(path: string, options?: RequestInit): Promise<T> {
    assert.ok(path.startsWith('/api/'));
    const response = await request(
      options?.method ?? 'GET',
      path,
      options?.body ? JSON.parse(String(options.body)) : undefined,
    );
    if (response.status >= 400)
      throw new Error(`${path}: ${JSON.stringify(response.body)}`);
    return response.body as T;
  },
};
const out = resolve(
  fileURLToPath(new URL('../../../.context/goals', import.meta.url)),
);
mkdirSync(out, { recursive: true });
const notesPath = mkdtempSync(join(out, 'live-vault-'));
writeFileSync(
  join(notesPath, 'Pebble launch.md'),
  '# Pebble launch\n\nPebble is a reading app. The landing page should explain a calm reading list, a daily reading habit and a private reading journal. Draft copy is the remaining launch blocker. This is synthetic test data.\n',
);
const notes = createGoalNotes(notesPath)!;
const now = new Date();
const start = now.toISOString().slice(0, 10);
const end = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
const id = randomUUID();
const task = await api.request<{ id: string }>('/api/tasks', {
  method: 'POST',
  body: JSON.stringify({
    title: 'Draft Pebble landing page copy',
    description:
      'Pebble launches in three days. No copy exists yet. Draft a headline and three feature captions using the Pebble launch note, for review before publishing. No external dependencies.',
  }),
});
await api.request('/api/tasks', {
  method: 'POST',
  body: JSON.stringify({ title: 'Buy groceries for dinner' }),
});
await api.request(`/api/goals/${id}`, {
  method: 'PUT',
  body: JSON.stringify({
    id,
    revision: 0,
    title: 'Launch the Pebble reading app',
    timeframe: { start, end, precision: 'custom', timeZone: 'UTC' },
  }),
});

const config = JSON.parse(
  readFileSync(join(homedir(), '.lucidity/config.json'), 'utf8'),
);
const provider = config.codeProvider ?? 'claude';
const engine: AgentExecutor =
  provider === 'codex'
    ? new CodexExecutor()
    : new ClaudeAgentExecutor({ oauthToken: config.oauthToken });
const turns: { durationMs: number; text: string; costUsd?: number }[] = [];
const executor = {
  async run(input: ExecutorRunInput) {
    assert.equal(input.noTools, true);
    assert.equal(input.mcp, undefined);
    assert.ok(turns.length < 6, 'The trial must remain bounded');
    const began = Date.now();
    console.log(`Live ${provider} turn ${turns.length + 1} started`);
    const result = await engine.run({
      ...input,
      cwd: notesPath,
      model: config.codeModel === 'default' ? undefined : config.codeModel,
      effort: config.codeEffort === 'auto' ? undefined : config.codeEffort,
    });
    turns.push({
      durationMs: Date.now() - began,
      text: result.text,
      costUsd: result.costUsd,
    });
    writeFileSync(
      join(out, 'live-trial-turns.json'),
      JSON.stringify({ provider, turns }, null, 2),
    );
    console.log(
      `Live turn ${turns.length} finished in ${Date.now() - began}ms`,
    );
    return result;
  },
};
const detail = async (): Promise<GoalDetail> => {
  const snapshot = GoalsSnapshotSchema.parse(await api.request('/api/goals'));
  return snapshot.goals.find((item) => item.goal.id === id)!;
};
try {
  console.log((await runGoalTracking({ api, executor, notes })).text);
  const checked = await detail();
  assert.equal(
    checked.checks.length,
    1,
    'The live assessment must be recorded',
  );
  assert.ok(
    checked.links.some((link) => link.id === task.id && link.source === 'ai'),
  );
  assert.ok(
    checked.links.some((link) => link.kind === 'note' && link.source === 'ai'),
  );
  assert.ok(
    !JSON.stringify(checked).includes('Pebble launch.md'),
    'Private note paths stay out of the API',
  );
  const action = checked.actions.find((item) => item.status === 'proposed');
  assert.ok(
    action,
    'A blocked launch with a concrete copy task should offer useful draft help',
  );
  assert.ok(
    !/[0-9a-f]{8}-[0-9a-f-]{27}/i.test(action.instruction),
    'Source IDs belong in references, not the instruction shown to the person',
  );
  const before = turns.length;
  await runGoalTracking({ api, executor, notes });
  assert.equal(
    turns.length,
    before,
    'Pending work never executes and a completed daily check is not repeated',
  );
  await api.request(`/api/goals/${id}/actions/${action.id}/decision`, {
    method: 'POST',
    body: JSON.stringify({
      decision: 'approve',
      expectedUpdatedAt: action.updatedAt,
    }),
  });
  console.log((await runGoalTracking({ api, executor, notes })).text);
  const finished = await detail();
  const result = finished.actions.find((item) => item.id === action.id)!;
  assert.equal(result.status, 'completed');
  if (action.references.some((ref) => ref.kind === 'note')) {
    assert.equal(result.resultMarkdown, null);
    assert.equal(result.resultNoteId, action.id);
    assert.ok(notes.read(action.id).content.length > 80);
  } else assert.ok(result.resultMarkdown && result.resultMarkdown.length > 80);
  const finalTurns = turns.length;
  await runGoalTracking({ api, executor, notes });
  assert.equal(turns.length, finalTurns, 'A completed draft is never rerun');
  writeFileSync(
    join(out, 'live-trial-result.json'),
    JSON.stringify(
      { provider, turns: turns.length, notesPath, detail: finished },
      null,
      2,
    ),
  );
  console.log(
    `PASS: discovery, check, proposal, approval, saved draft and restart deduplication (${turns.length} live turns).`,
  );
} finally {
  await engine.dispose?.();
  await (db as unknown as { $client: { end(): Promise<void> } }).$client.end();
}
// API test imports also install background timers. All trial work is awaited above.
process.exit(0);
