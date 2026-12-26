import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor } from '@lucidity/runtime';
import {
  AgentAutomationInputSchema,
  automationApprovalContent,
  type AutomationPlanInput,
} from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { ConnectionEvent } from '../connectionHistory.js';
import { AutomationStore } from './store.js';
import { AutomationService } from './service.js';
import { createAgentAutomation } from './agent.js';
import { overdueFrom, type OverdueTask, type Release, type TriggerSignals } from './triggers.js';

const GB = 1024 ** 3;
const START = Date.parse('2026-12-26T12:00:00Z');

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-events-'));
  let now = START;
  const prompts: string[] = [];
  const signal = {
    free: 100 * GB,
    events: [] as ConnectionEvent[],
    releases: [] as Release[],
    overdue: [] as OverdueTask[],
  };
  const signals: TriggerSignals = {
    freeBytes: async () => signal.free,
    connectionEvents: () => signal.events,
    releases: async () => signal.releases,
    overdueTasks: async () => signal.overdue,
  };
  const provider: AgentExecutor = {
    name: 'fake',
    async run() {
      throw new Error('Use streaming');
    },
    async *runStream(input) {
      prompts.push(input.userPrompt);
      yield { type: 'done', text: JSON.stringify({ outcome: 'ready', summary: 'Looked.' }) };
    },
  };
  const grants = new Set<string>();
  // A new service over the same files is what a daemon restart is.
  const boot = () => {
    const store = new AutomationStore(join(directory, 'automations'));
    const agent = createAgentAutomation({
      directory,
      store,
      providers: { claude: provider, codex: provider },
      config: { repos: [], repoRoots: [] } as unknown as DaemonConfig,
    });
    const service = new AutomationService({
      store,
      now: () => new Date(now),
      signals,
      collectGrant: async (jobId, hash) => grants.delete(`${jobId}:${hash}`),
      connections: () => ({ figma: false, pinterest: false }),
      validateRepo: () => {},
      validateInput: agent.validateInput,
      scheduledWork: () => true,
      saveGuidance: async () => {},
      execute: (_job, run, abort) => agent.execute(run, abort),
    });
    return { store, service };
  };
  let current = boot();
  t.after(async () => {
    await current.service.stop();
    rmSync(directory, { recursive: true, force: true });
  });
  const settle = async () => {
    for (;;) {
      if (!current.store.runs().some((run) => run.status === 'running')) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return {
    prompts,
    signal,
    get store() {
      return current.store;
    },
    get service() {
      return current.service;
    },
    job: () => current.service.snapshot().jobs[0]!,
    runs: () => current.store.runs(),
    settle,
    async restart() {
      await current.service.stop();
      current = boot();
    },
    later(minutes: number) {
      now += minutes * 60_000;
    },
    now: () => now,
    async check() {
      await current.service.checkTriggers();
      await settle();
    },
    async approved(plan: Partial<AutomationPlanInput>) {
      const saved = await current.service.command({
        action: 'save',
        input: AgentAutomationInputSchema.parse({
          workflow: 'agent',
          name: 'Watch',
          brief: 'Act on it',
          reviewRequired: false,
          schedule: { frequency: 'manual', time: '13:00', timezone: 'UTC' },
        }),
      });
      await current.service.command({ action: 'plan', jobId: saved.jobId!, plan: { data: [], ...plan } });
      const hash = current.service.snapshot().jobs[0]!.planState!.hash;
      grants.add(`${saved.jobId}:${hash}`);
      await current.service.command({ action: 'approve-plan', jobId: saved.jobId!, hash, enable: true });
      return saved.jobId!;
    },
  };
}

test('low disk starts one run per event, across a restart', async (t) => {
  const f = fixture(t);
  await f.approved({
    triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }],
  });
  await f.check();
  assert.equal(f.runs().length, 0);

  f.signal.free = 4 * GB;
  await f.check();
  await f.check();
  assert.equal(f.runs().length, 1);
  const [run] = f.runs();
  assert.equal(run!.status, 'completed', run!.error);
  assert.equal(run!.event?.kind, 'disk-below');
  assert.match(run!.summary, /Free disk is 4\.0 GB, below the 10 GB limit/);

  await f.restart();
  f.later(120);
  await f.check();
  assert.equal(f.runs().length, 1, 'still the same low disk');

  // It recovers and drops again inside the cooldown: held back, then reported once.
  await f.restart();
  f.signal.free = 50 * GB;
  await f.check();
  f.signal.free = 3 * GB;
  await f.check();
  assert.equal(f.runs().length, 2);
  f.later(10);
  f.signal.free = 50 * GB;
  await f.check();
  f.signal.free = 2 * GB;
  await f.check();
  assert.equal(f.runs().length, 2);
  f.later(60);
  await f.check();
  assert.equal(f.runs().length, 3);
});

test('a lost connection is reported once, after the computer is back', async (t) => {
  const f = fixture(t);
  await f.approved({ triggers: [{ kind: 'connection-down', minutes: 5, cooldownMinutes: 5 }] });
  const at = (minutes: number) => START + minutes * 60_000;
  f.signal.events = [{ kind: 'up', at: at(-10) }, { kind: 'down', at: at(1), code: 1006 }];
  f.later(30);
  await f.check();
  assert.equal(f.runs().length, 0, 'still offline');
  f.signal.events.push({ kind: 'up', at: at(29) });
  await f.check();
  assert.equal(f.runs().length, 1);
  assert.match(f.runs()[0]!.summary, /down for 28m 0s/);
  assert.match(f.runs()[0]!.summary, /once it was back online/);
  await f.restart();
  f.later(60);
  // A server restart, a short drop and the handled outage start nothing.
  f.signal.events.push({ kind: 'down', at: at(40), code: 1012 }, { kind: 'up', at: at(50) },
    { kind: 'down', at: at(60), code: 1006 }, { kind: 'up', at: at(62) });
  await f.check();
  assert.equal(f.runs().length, 1);
});

test('only releases and overdue tasks that are new start a run', async (t) => {
  const f = fixture(t);
  const release = (id: string, publishedAt: string): Release =>
    ({ id, name: `v${id}`, url: `https://example.test/${id}`, publishedAt });
  f.signal.releases = [release('1', '2026-12-25T00:00:00Z')];
  f.signal.overdue = [{ id: 'old', title: 'Already late', due: '2026-12-01' }];
  await f.approved({
    triggers: [
      { kind: 'release', repository: 'fixture/releases', cooldownMinutes: 5 },
      { kind: 'task-overdue', cooldownMinutes: 5 },
    ],
  });
  await f.check();
  assert.equal(f.runs().length, 0);
  f.signal.releases.push(release('2', '2026-12-26T12:01:00Z'));
  f.signal.overdue.push({ id: 'new', title: 'Just late', due: '2026-12-26' });
  f.later(11);
  await f.check();
  assert.equal(f.runs().length, 1);
  assert.equal(f.runs()[0]!.event?.kind, 'several');
  assert.match(f.runs()[0]!.summary, /published v2/);
  assert.match(f.runs()[0]!.summary, /Just late/);
  assert.doesNotMatch(f.runs()[0]!.summary, /Already late|published v1/);
  await f.restart();
  f.later(30);
  await f.check();
  assert.equal(f.runs().length, 1);
});

test('a date without a time is overdue only the next day', () => {
  const task = { id: '1', title: 'T', projectId: null, dueDate: '2026-12-26T00:00:00.000Z', dueDatePrecision: 'date' as const };
  assert.equal(overdueFrom([task], new Date('2026-12-26T20:00:00Z'), 'UTC').length, 0);
  assert.equal(overdueFrom([task], new Date('2026-12-27T01:00:00Z'), 'UTC').length, 1);
});

test('a plan this version does not understand is refused, whatever was approved', async (t) => {
  const f = fixture(t);
  const jobId = await f.approved({ triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }] });
  for (const extra of [
    { triggers: [{ kind: 'moon-phase' }] },
    { actions: [{ kind: 'merge-pr' }] },
    { somethingNew: true },
  ]) {
    const stored = f.store.jobs()[0]!;
    f.store.saveJob({ ...stored, plan: { data: [], ...extra } });
    await assert.rejects(f.service.command({ action: 'run', jobId }), /newer version/);
    f.signal.free = 1 * GB;
    await f.check();
    assert.equal(f.runs().length, 0);
  }
  // Older daemons read only this bucket, so they never see a job with a plan.
  assert.equal(f.store.runtime.list('automation-jobs').length, 0);
  assert.equal(f.store.runtime.list('automation-plan-jobs').length, 1);
});

test('approvals from before triggers and actions still match, and anything new does not', () => {
  const input = { brief: 'Check the internet', sources: ['tasks', 'notes'] };
  const plan = { data: ['disk', 'connection'], script: { runtime: 'node', source: 'console.log(1)', timeoutSeconds: 60 } };
  const hash = (value: object) =>
    createHash('sha256').update(automationApprovalContent(input, { ...plan, ...value })).digest('hex');
  const released = '45a6515e1ce905802dcc1e30ab8350956f59b85546887e1541fccfdd7f105e78';
  assert.equal(hash({}), released);
  assert.equal(hash({ triggers: [], until: '2027-01-01T00:00:00Z', maxRuns: 3 }), released);
  const task = { kind: 'create-task', projectId: null, limit: 1 };
  const changes = [
    { triggers: [{ kind: 'disk-below', gigabytes: 10, cooldownMinutes: 60 }] },
    { triggers: [{ kind: 'disk-below', gigabytes: 11, cooldownMinutes: 60 }] },
    { actions: [task] },
    { actions: [{ ...task, limit: 2 }] },
    { actions: [task], maxRuns: 3 },
    { actions: [{ ...task, projectId: '019c3705-bee7-7d39-aed8-18bfd0344ae1' }] },
    { later: 'field' },
  ];
  assert.equal(new Set([released, ...changes.map(hash)]).size, changes.length + 1);
  assert.equal(hash({ actions: [task] }), hash({ actions: [{ limit: 1, projectId: null, kind: 'create-task' }] }));
});
