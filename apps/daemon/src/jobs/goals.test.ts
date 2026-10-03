import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ExecutorRunInput } from '@lucidity/runtime';
import {
  GoalSchema,
  type GoalDetail,
  type GoalAction,
  type GoalCandidate,
} from '@lucidity/shared';
import { runGoalTracking } from './goals.js';

const now = new Date('2026-10-19T10:00:00Z');
function fixture() {
  const detail: GoalDetail = {
    goal: GoalSchema.parse({
      id: randomUUID(),
      title: 'Launch Lucidity',
      revision: 1,
      timeframe: {
        start: '2026-10-01',
        end: '2026-10-31',
        precision: 'month',
        timeZone: 'UTC',
      },
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }),
    links: [],
    checks: [],
    actions: [],
  };
  const candidate: GoalCandidate = {
    kind: 'project',
    id: randomUUID(),
    title: 'Lucidity',
    description: 'App launch',
    updatedAt: now.toISOString(),
    status: 'active',
    projectId: null,
  };
  const calls: { path: string; body: any }[] = [];
  const prompts: ExecutorRunInput[] = [];
  let reply = {
    links: [],
    summary: 'No completed work recorded.',
    help: null,
  } as unknown;
  const api = {
    async request<T>(path: string, options?: RequestInit): Promise<T> {
      const body = options?.body ? JSON.parse(String(options.body)) : undefined;
      calls.push({ path, body });
      if (path === '/api/goals')
        return { goals: [detail], refreshedAt: now.toISOString() } as T;
      if (path.includes('/context'))
        return {
          detail,
          candidates: [candidate],
          evidence: [],
          complete: true,
        } as T;
      if (path.endsWith('/links')) {
        detail.links.push({
          ...body,
          available: true,
          title: candidate.title,
          updatedAt: now.toISOString(),
        });
        detail.goal.revision++;
        return detail as T;
      }
      if (path.endsWith('/checks')) {
        detail.checks.push({
          key: 'daily:2026-10-19',
          cadence: 'daily',
          start: '2026-10-19',
          end: '2026-10-19',
          checkedAt: now.toISOString(),
          signal: 'quiet',
          summary: body.summary,
          evidence: [],
          references: [],
          timeframe: detail.goal.timeframe,
        });
        return detail as T;
      }
      if (path.endsWith('/claim')) {
        detail.actions[0]!.status = 'running';
        return { action: detail.actions[0], sources: [candidate] } as T;
      }
      if (path.endsWith('/finish')) {
        detail.actions[0]!.status = body.failed ? 'failed' : 'completed';
        return detail as T;
      }
      throw new Error('Unexpected path ' + path);
    },
  };
  const executor = {
    async run(input: ExecutorRunInput) {
      prompts.push(input);
      return { text: JSON.stringify(reply) };
    },
  };
  const action = (status: GoalAction['status']): GoalAction => ({
    id: randomUUID(),
    goalId: detail.goal.id,
    title: 'Draft captions',
    instruction: 'Draft five captions.',
    references: [candidate],
    status,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    resultNoteId: null,
    resultMarkdown: null,
    error: null,
  });
  function checked() {
    detail.checks.push({
      key: 'daily:2026-10-19',
      cadence: 'daily',
      start: '2026-10-19',
      end: '2026-10-19',
      checkedAt: now.toISOString(),
      signal: 'quiet',
      summary: 'No milestone yet.',
      evidence: [],
      references: [],
      timeframe: detail.goal.timeframe,
    });
  }
  return {
    detail,
    candidate,
    calls,
    prompts,
    api,
    executor,
    action,
    checked,
    now: () => now,
    setReply: (value: unknown) => {
      reply = value;
    },
  };
}
test('quiet checks run once per local day, and malformed model output leaves the day retryable', async () => {
  const f = fixture();
  const result = await runGoalTracking(f);
  assert.match(result.text, /1 check/);
  assert.equal(
    f.calls.filter((call) => call.path.endsWith('/checks')).length,
    1,
  );
  assert.ok(
    f.prompts.every(
      (input) => input.noTools && input.outputSchema && !input.mcp,
    ),
  );
  f.prompts.length = 0;
  await runGoalTracking(f);
  assert.equal(f.prompts.length, 0);
  const invalid = fixture();
  invalid.setReply({ invented: true });
  assert.match((await runGoalTracking(invalid)).text, /1 waiting to retry/);
  assert.equal(invalid.detail.checks.length, 0);
});
test('discovery accepts known, confident references and respects rejected links', async () => {
  const f = fixture();
  f.setReply({
    links: [
      { ...f.candidate, confidence: 0.99, reason: 'The app being launched' },
      { kind: 'task', id: randomUUID(), confidence: 1, reason: 'Invented' },
    ],
    summary: 'Waiting on launch work.',
    help: null,
  });
  await runGoalTracking(f);
  assert.equal(
    f.calls.filter((call) => call.path.endsWith('/links')).length,
    1,
  );
  const rejected = fixture();
  rejected.detail.links = [
    {
      ...rejected.candidate,
      source: 'manual',
      state: 'rejected',
      reason: 'Unrelated',
      available: true,
      updatedAt: now.toISOString(),
    },
  ];
  rejected.setReply({
    links: [{ ...rejected.candidate, confidence: 1, reason: 'Try again' }],
    summary: 'No evidence.',
    help: null,
  });
  await runGoalTracking(rejected);
  assert.equal(
    rejected.calls.filter((call) => call.path.endsWith('/links')).length,
    0,
  );
});
test('a proposal never executes; approval allows only a tool-free draft and its stored result', async () => {
  const pending = fixture();
  pending.checked();
  pending.detail.actions = [pending.action('proposed')];
  await runGoalTracking(pending);
  assert.equal(pending.prompts.length, 0);
  const approved = fixture();
  approved.checked();
  approved.detail.actions = [approved.action('approved')];
  approved.setReply({ markdown: '# Draft\nFive captions to review.' });
  await runGoalTracking(approved);
  assert.equal(approved.prompts.length, 1);
  assert.equal(approved.prompts[0]!.noTools, true);
  assert.match(approved.prompts[0]!.userPrompt, /Draft five captions/);
  assert.equal(
    approved.calls.filter((call) => call.path.endsWith('/finish'))[0]!.body
      .markdown,
    '# Draft\nFive captions to review.',
  );
  await runGoalTracking(approved);
  assert.equal(
    approved.prompts.length,
    1,
    'completed work never executes twice',
  );
});
test('approved work can finish even when a new assessment fails', async () => {
  const f = fixture();
  f.detail.actions = [f.action('approved')];
  let runs = 0;
  const executor = {
    async run() {
      if (runs++ === 0) return { text: JSON.stringify({ markdown: '# Approved draft' }) };
      throw new Error('Assessment temporarily unavailable');
    },
  };
  const result = await runGoalTracking({ ...f, executor });
  assert.match(result.text, /1 approved draft/);
  assert.match(result.text, /1 waiting to retry/);
  assert.equal(f.detail.actions[0]!.status, 'completed');
  assert.equal(f.detail.checks.length, 0);
});
test('private note contents and draft outputs stay in the vault', async () => {
  const f = fixture();
  f.checked();
  const id = randomUUID();
  const action = f.action('approved');
  action.references = [{ kind: 'note', id }];
  f.detail.actions = [action];
  const privateNote = {
    ...f.candidate,
    kind: 'note' as const,
    id,
    path: 'Private.md',
    content: 'Secret launch notes',
    description: 'Secret launch notes',
  };
  const outputs: string[] = [];
  f.setReply({ markdown: '# Secret caption draft' });
  await runGoalTracking({
    ...f,
    notes: {
      list: () => ({ notes: [privateNote], complete: true }),
      link: () => {},
      read: (noteId) => {
        if (noteId !== id) throw new Error('No draft yet');
        return privateNote;
      },
      saveDraft: (_id, markdown) => {
        outputs.push(markdown);
      },
    },
  });
  assert.deepEqual(outputs, ['# Secret caption draft']);
  assert.ok(!JSON.stringify(f.calls).includes('Secret'));
  assert.equal(
    f.calls.find((call) => call.path.endsWith('/finish'))!.body.noteId,
    action.id,
  );
});
test('cancelling while the model runs aborts it and does not save a draft', async () => {
  const f = fixture();
  f.checked();
  f.detail.actions = [f.action('approved')];
  const executor = {
    async run(input: ExecutorRunInput) {
      f.detail.actions[0]!.status = 'cancelled';
      await new Promise<void>((resolve) =>
        input.signal!.addEventListener('abort', () => resolve(), {
          once: true,
        }),
      );
      return { text: JSON.stringify({ markdown: 'Late output' }) };
    },
  };
  // Keep one handle alive while the production poll is unref'ed.
  const keepAlive = setTimeout(() => {}, 1000);
  await runGoalTracking({
    ...f,
    executor,
    signal: new AbortController().signal,
    cancellationPollMs: 2,
  });
  clearTimeout(keepAlive);
  assert.ok(!f.calls.some((call) => call.body?.markdown));
});
