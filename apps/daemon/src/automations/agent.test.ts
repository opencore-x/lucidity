import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  AgentAutomationInputSchema,
  type AutomationRun,
} from '@lucidity/shared';
import type {
  AgentExecutor,
  ExecutorRunInput,
  ExecutorStreamEvent,
} from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import { AutomationStore } from './store.js';
import { createAgentAutomation } from './agent.js';
import { installAutomationSkill } from './skill.js';

function fixture(
  t: TestContext,
  stream: (input: ExecutorRunInput) => AsyncIterable<ExecutorStreamEvent>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-agent-automation-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const store = new AutomationStore(join(directory, 'automations'));
  const executor: AgentExecutor = {
    name: 'fake',
    async run() {
      throw new Error('Use streaming');
    },
    runStream: stream,
  };
  const runner = createAgentAutomation({
    directory,
    store,
    providers: { claude: executor, codex: executor },
    config: {
      apiKey: 'test',
      apiUrl: 'https://api.example.test',
      repos: [],
      repoRoots: [],
    } as unknown as DaemonConfig,
  });
  const run: AutomationRun = {
    id: 'trial',
    jobId: 'custom',
    jobName: 'Plan',
    stage: 'agent',
    trigger: 'manual',
    status: 'running',
    startedAt: '2026-09-20T10:00:00.000Z',
    summary: '',
    directions: [],
    feedback: [],
    input: AgentAutomationInputSchema.parse({
      workflow: 'agent',
      name: 'Plan',
      brief: 'Plan the week from tasks',
      sources: ['tasks'],
      schedule: { frequency: 'manual', timezone: 'Asia/Kolkata' },
    }),
  };
  return { directory, store, runner, run };
}

test('general trial grants only selected read sources, persists a full result, and removes credentials', async (t) => {
  let path = '';
  const f = fixture(t, async function* (input) {
    path = input.mcp!.configPath;
    const server = JSON.parse(readFileSync(path, 'utf8')).mcpServers.lucidity;
    assert.equal(server.env.LUCIDITY_DAEMON_CONFIG_PATH, undefined);
    assert.equal(server.env.LUCIDITY_NOTES_PATH, undefined);
    assert.deepEqual(input.readTools, []);
    assert.equal(input.permissionMode, undefined);
    assert.ok(input.mcp!.allowedTools!.includes('mcp__lucidity__get_today'));
    assert.ok(
      !input.mcp!.allowedTools!.some((name) =>
        /create|update|delete|automation|note|journal/.test(name),
      ),
    );
    yield { type: 'session', sessionId: 'saved-session' };
    yield {
      type: 'done',
      text: JSON.stringify({
        outcome: 'ready',
        summary: '## This week\nFinish task #42 first.',
      }),
      costUsd: 0.01,
    };
  });
  const result = await f.runner.execute(f.run, new AbortController().signal);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.summary, '## This week\nFinish task #42 first.');
  assert.match(f.store.run(f.run.id).sessionId!, /^lucidity-session:/);
  assert.equal(existsSync(path), false);
});

test('general runs enforce source availability and tool limits before reporting success', async (t) => {
  const f = fixture(t, async function* () {
    for (let i = 0; i < 6; i++)
      yield {
        type: 'tool_call',
        name: 'mcp__lucidity__get_today',
        phase: 'start',
      };
    yield { type: 'done', text: '{"outcome":"ready","summary":"Too late"}' };
  });
  assert.ok(!f.runner.supportedSources().includes('notes'));
  assert.throws(
    () =>
      f.runner.validateInput({
        ...f.run.input!,
        workflow: 'agent',
        sources: ['notes'],
      } as never),
    /Connect your Notes/,
  );
  f.run.input = AgentAutomationInputSchema.parse({
    ...f.run.input,
    maxToolCalls: 5,
  });
  await assert.rejects(
    f.runner.execute(f.run, new AbortController().signal),
    /tool-call limit/,
  );
});

test('blocked and skipped reports are not mislabeled as useful completed work', async (t) => {
  let outcome = 'blocked';
  const f = fixture(t, async function* () {
    yield {
      type: 'done',
      text: JSON.stringify({ outcome, summary: 'No source access' }),
    };
  });
  await assert.rejects(
    f.runner.execute(f.run, new AbortController().signal),
    /No source access/,
  );
  outcome = 'skipped';
  assert.equal(
    (await f.runner.execute(f.run, new AbortController().signal)).status,
    'skipped',
  );
});

test('portable skill installs for both clients in a chosen project and preserves customizations', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-skill-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const paths = installAutomationSkill('both', directory);
  assert.equal(paths.length, 2);
  for (const path of paths)
    assert.match(readFileSync(path, 'utf8'), /name: lucidity-automations/);
  assert.deepEqual(installAutomationSkill('both', directory), paths);
});
