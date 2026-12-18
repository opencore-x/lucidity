import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeckDesignerInputSchema, type AutomationRun } from '@lucidity/shared';
import { AutomationStore } from './store.js';
import {
  AutomationService,
  nextOccurrence,
  type AutomationServiceDeps,
} from './service.js';
import { importJobHistory } from './history.js';
import { WorkAdmission } from '../updates/admission.js';

const input = () =>
  DeckDesignerInputSchema.parse({
    repoId: 'lucidity',
    pinterestUrl: 'https://www.pinterest.com/ankit/design/',
    figmaUrl: 'https://www.figma.com/design/abc/Deck',
    brief: 'Explore Today cards',
    schedule: { timezone: 'Asia/Kolkata' },
  });
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture(t: TestContext, execute?: AutomationServiceDeps['execute']) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-automations-'));
  const store = new AutomationStore(dir);
  let now = new Date('2026-09-18T12:00:00Z');
  const calls: AutomationRun[] = [];
  const deps: AutomationServiceDeps = {
    store,
    now: () => now,
    connections: () => ({ figma: true, pinterest: false }),
    validateRepo: (id) => {
      if (id !== 'lucidity') throw new Error('Unknown repository');
    },
    scheduledWork: () => true,
    saveGuidance: async () => {},
    execute: async (job, run, signal) => {
      calls.push(run);
      return execute
        ? execute(job, run, signal)
        : {
            status: 'needs_review',
            summary: 'Three ideas',
            directions: [
              {
                id: 'B',
                title: 'Editorial',
                description: 'Clear',
                figmaUrl: 'https://www.figma.com/design/abc/Deck?node-id=1-2',
              },
            ],
          };
    },
  };
  const service = new AutomationService(deps);
  t.after(async () => {
    await service.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    store,
    service,
    calls,
    deps,
    advance: (date: string) => {
      now = new Date(date);
    },
  };
}

test('next occurrence uses the chosen timezone and daylight saving rules', () => {
  assert.equal(
    nextOccurrence(input().schedule, new Date('2026-09-18T12:00:00Z')),
    '2026-09-20T04:30:00.000Z',
  );
  assert.equal(
    nextOccurrence(
      {
        ...input().schedule,
        frequency: 'daily',
        time: '12:00',
        timezone: 'America/New_York',
      },
      new Date('2026-03-07T18:00:00Z'),
    ),
    '2026-03-08T16:00:00.000Z',
  );
});

test('a job starts paused, persists, and a manual run has an immutable input snapshot', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  assert.equal(f.store.jobs()[0]!.enabled, false);
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  await f.service.command({
    action: 'save',
    jobId,
    input: { ...input(), brief: 'A new brief' },
  });
  assert.equal(f.store.run(runId!).input?.brief, 'Explore Today cards');
  assert.equal(new AutomationStore(f.dir).run(runId!).status, 'needs_review');
  await assert.rejects(
    f.service.command({
      action: 'save',
      input: { ...input(), repoId: 'outside' },
    }),
    /Unknown repository/,
  );
});

test('repeated ticks and manual requests cannot overlap one job', async (t) => {
  let release!: () => void;
  const f = fixture(t, async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return { summary: 'done' };
  });
  const { jobId } = await f.service.command({
    action: 'save',
    input: { ...input(), enabled: true },
  });
  f.advance('2026-09-20T04:30:01Z');
  f.service.tick();
  f.service.tick();
  await settle();
  assert.equal(f.calls.length, 1);
  assert.equal(f.store.jobs()[0]!.nextRunAt, '2026-09-27T04:30:00.000Z');
  await assert.rejects(
    f.service.command({ action: 'run', jobId }),
    /already has a running/,
  );
  release();
  await settle();
});

test('missed runs skip or coalesce once; pause and restart retain edited schedules', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({
    action: 'save',
    input: { ...input(), enabled: true },
  });
  f.advance('2026-09-22T08:00:00Z');
  f.service.tick();
  assert.equal(f.calls.length, 0);
  assert.equal(f.store.runs()[0]!.status, 'skipped');
  await f.service.command({
    action: 'save',
    jobId,
    input: { ...input(), enabled: true, catchUp: 'once' },
  });
  f.advance('2026-10-02T08:00:00Z');
  f.service.tick();
  f.service.tick();
  await settle();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.trigger, 'catch-up');
  await f.service.command({
    action: 'enable',
    jobId,
    enabled: true,
    pausedUntil: '2026-10-16T08:00:00.000Z',
  });
  assert.equal(f.store.jobs()[0]!.nextRunAt, '2026-10-18T04:30:00.000Z');
  f.service.registerBuiltin('builtin:briefing', 'Briefing', input().schedule);
  await f.service.command({
    action: 'schedule',
    jobId: 'builtin:briefing',
    schedule: { ...input().schedule, time: '11:00' },
  });
  f.service.registerBuiltin('builtin:briefing', 'Briefing', input().schedule);
  assert.equal(
    f.store.jobs().find((job) => job.id === 'builtin:briefing')!.schedule.time,
    '11:00',
  );
});

test('a builtin rename preserves its saved schedule and pause state', async (t) => {
  const f = fixture(t);
  const id = 'builtin:fastmode-review';
  f.service.registerBuiltin(id, 'Fast mode review', input().schedule);
  await f.service.command({ action: 'schedule', jobId: id, schedule: { ...input().schedule, time: '11:00' } });
  await f.service.command({ action: 'enable', jobId: id, enabled: false });
  const previous = f.store.jobs().find((job) => job.id === id)!;
  f.advance('2026-09-19T12:00:00Z');
  f.service.registerBuiltin(id, 'Fast AI review', input().schedule);
  assert.deepEqual(f.store.jobs().find((job) => job.id === id), {
    ...previous, name: 'Fast AI review', updatedAt: '2026-09-19T12:00:00.000Z',
  });
});

test('restart marks unfinished runs interrupted, without replaying external writes', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  f.store.saveRun({
    id: 'unfinished',
    jobId: jobId!,
    jobName: 'Deck designer',
    stage: 'design',
    trigger: 'manual',
    status: 'running',
    startedAt: '2026-09-18T10:00:00.000Z',
    summary: '',
    directions: [],
    feedback: [],
  });
  const restarted = new AutomationService(f.deps);
  assert.equal(restarted.snapshot().runs[0]!.status, 'interrupted');
  assert.equal(f.calls.length, 0);
});

test('review chooses a real direction, revisions preserve feedback, and implementation needs approval', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  await assert.rejects(
    f.service.command({ action: 'implement', runId }),
    /Approve a design/,
  );
  await assert.rejects(
    f.service.command({
      action: 'review',
      runId,
      decision: 'approve',
      directionId: 'invented',
    }),
    /Choose a direction/,
  );
  const revised = await f.service.command({
    action: 'revise',
    runId,
    feedback: 'More space',
  });
  await settle();
  assert.equal(f.store.run(revised.runId!).parentRunId, runId);
  assert.equal(f.store.run(revised.runId!).feedback[0]!.text, 'More space');
  await f.service.command({
    action: 'review',
    runId,
    decision: 'approve',
    directionId: 'B',
  });
  const reworked = await f.service.command({
    action: 'revise',
    runId,
    feedback: 'Try a quieter version',
  });
  await settle();
  assert.equal(
    f.store.run(reworked.runId!).selectedDirectionId,
    undefined,
    'new proposals require a fresh selection',
  );
  await assert.rejects(
    f.service.command({ action: 'implement', runId: reworked.runId }),
    /Approve a design/,
  );
  const implemented = await f.service.command({ action: 'implement', runId });
  await settle();
  assert.equal(f.store.run(implemented.runId!).stage, 'implementation');
  assert.equal(f.store.run(implemented.runId!).selectedDirectionId, 'B');
  await assert.rejects(
    f.service.command({
      action: 'review',
      runId: implemented.runId,
      decision: 'approve',
      directionId: 'B',
    }),
    /Choose a design proposal/,
  );
  await assert.rejects(
    f.service.command({ action: 'implement', runId }),
    /already has an implementation/,
  );
});

test('cancellation aborts execution and stays cancelled even if a provider returns late', async (t) => {
  const f = fixture(t, async (_job, _run, signal) => {
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    return { status: 'needs_review', summary: 'Late result' };
  });
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  await f.service.command({ action: 'cancel', runId });
  await settle();
  assert.equal(f.store.run(runId!).status, 'cancelled');
});

test('store corruption is surfaced instead of overwritten and path traversal is rejected', (t) => {
  const f = fixture(t);
  assert.throws(() => f.store.run('../jobs'), /Invalid run ID/);
  f.store.runtime.set('automation-jobs', 'broken', { id: 'broken' });
  assert.throws(() => f.store.jobs());
});

test('review queue includes older proposals outside a paginated history response', (t) => {
  const f = fixture(t);
  for (let index = 0; index < 25; index++) {
    f.store.saveRun({
      id: `run-${String(index).padStart(3, '0')}`,
      jobId: 'job',
      jobName: 'Designer',
      stage: 'design',
      trigger: 'manual',
      status: index === 0 ? 'needs_review' : 'completed',
      startedAt: '2026-09-20T10:00:00.000Z',
      summary: 'Saved',
      directions: [],
      feedback: [],
    });
  }
  const snapshot = f.service.snapshot();
  assert.equal(snapshot.runs.length, 20);
  assert.equal(snapshot.pendingRuns[0]?.id, 'run-000');
  assert.equal(
    f.service.snapshot({ before: snapshot.nextBefore }).runs.length,
    5,
  );
});

test('legacy job history is imported once without duplicating later mirrored runs', (t) => {
  const f = fixture(t);
  f.service.registerBuiltin('builtin:briefing', 'Briefing', input().schedule);
  const row = {
    job: 'briefing',
    status: 'error',
    startedAt: '2026-09-20T02:30:00.000Z',
    finishedAt: '2026-09-20T02:31:00.000Z',
    error: 'Provider limit',
    durationMs: 60000,
  };
  const path = join(f.dir, '2026-09-20.jsonl');
  writeFileSync(path, JSON.stringify(row) + '\n{partial');
  importJobHistory(f.store, f.dir);
  assert.equal(f.store.runs()[0]?.error, 'Provider limit');
  writeFileSync(
    path,
    JSON.stringify(row) +
      '\n' +
      JSON.stringify({ ...row, startedAt: '2026-09-20T03:30:00.000Z' }),
  );
  importJobHistory(f.store, f.dir);
  assert.equal(f.store.runs().length, 1);
});

test('manual and weekday schedules do not create surprise weekend runs', () => {
  const schedule = input().schedule;
  assert.equal(
    nextOccurrence({ ...schedule, frequency: 'manual' }, new Date()),
    null,
  );
  assert.equal(
    nextOccurrence(
      { ...schedule, frequency: 'weekdays' },
      new Date('2026-09-18T12:00:00Z'),
    ),
    '2026-09-21T04:30:00.000Z',
  );
});

test('general jobs share the scheduler, revision history and attention queue without Figma or a repo', async (t) => {
  const f = fixture(t, async () => ({
    status: 'needs_review',
    summary: 'Proposed weekly plan',
  }));
  const { jobId } = await f.service.command({
    action: 'save',
    input: {
      workflow: 'agent',
      name: 'Plan',
      brief: 'Plan next week',
      sources: ['tasks'],
      schedule: { frequency: 'manual', timezone: 'Asia/Kolkata' },
    },
  });
  assert.equal(f.store.jobs()[0]!.kind, 'agent');
  assert.equal(f.store.jobs()[0]!.nextRunAt, null);
  await assert.rejects(
    f.service.command({ action: 'enable', jobId, enabled: true }),
    /Choose a schedule/,
  );
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  assert.equal(f.store.run(runId!).stage, 'agent');
  assert.equal(f.service.snapshot().pendingRuns[0]?.jobId, jobId);
  await f.service.command({ action: 'acknowledge', runId });
  assert.equal(f.service.snapshot().pendingRuns.length, 0);
  assert.equal(f.store.run(runId!).status, 'needs_review');
  const revised = await f.service.command({
    action: 'revise',
    runId,
    feedback: 'Keep Monday free',
  });
  await settle();
  assert.equal(f.store.run(revised.runId!).stage, 'agent');
  assert.equal(
    f.store.run(revised.runId!).feedback[0]?.text,
    'Keep Monday free',
  );
  await assert.rejects(
    f.service.command({ action: 'implement', runId }),
    /UI design/,
  );
  await assert.rejects(
    f.service.command({ action: 'save', jobId, input: input() }),
    /separate automation/,
  );
});

test('failed runs stay visible until acknowledged and retain their actual failure status', async (t) => {
  const f = fixture(t, async () => {
    throw new Error('Connection expired');
  });
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  assert.equal(f.service.snapshot().pendingRuns[0]?.status, 'failed');
  await f.service.command({ action: 'acknowledge', runId });
  assert.equal(f.service.snapshot().pendingRuns.length, 0);
  assert.equal(f.store.run(runId!).status, 'failed');
  assert.equal(f.store.run(runId!).error, 'Connection expired');
});

test('editing a temporarily paused job preserves its pause and next scheduled run', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  await f.service.command({
    action: 'enable',
    jobId,
    enabled: true,
    pausedUntil: '2026-10-16T08:00:00.000Z',
  });
  await f.service.command({
    action: 'save',
    jobId,
    input: { ...input(), enabled: true, brief: 'Updated instructions' },
  });
  assert.equal(f.store.jobs()[0]!.pausedUntil, '2026-10-16T08:00:00.000Z');
  assert.equal(f.store.jobs()[0]!.nextRunAt, '2026-10-18T04:30:00.000Z');
});

test('accepted resumable work waits while paused or disabled and cancellation survives restart', async (t) => {
  const f = fixture(t);
  f.deps.resumable = (job) => job.id === 'builtin:briefing';
  f.service.registerBuiltin('builtin:briefing', 'Briefing', { ...input().schedule, frequency: 'daily' });
  const run: AutomationRun = { id: 'accepted', jobId: 'builtin:briefing', jobName: 'Briefing', stage: 'builtin', trigger: 'scheduled', status: 'running', startedAt: '2026-09-18T10:00:00.000Z', summary: 'Saved answer', feedback: [], directions: [], workflow: { version: 1, attempts: 1, steps: [], possibleAdditionalCost: false } };
  f.store.saveRun(run);
  const job = f.store.jobs()[0]!;
  f.store.saveJob({ ...job, enabled: false });
  const restarted = new AutomationService(f.deps);
  restarted.tick();
  await settle();
  assert.equal(f.calls.length, 0);
  f.store.saveJob({ ...job, pausedUntil: '2026-09-19T10:00:00.000Z' });
  restarted.tick();
  await settle();
  assert.equal(f.calls.length, 0);
  await restarted.command({ action: 'cancel', runId: run.id });
  f.store.saveJob(job);
  new AutomationService(f.deps).tick();
  await settle();
  assert.equal(f.calls.length, 0);
  assert.equal(f.store.run(run.id).status, 'cancelled');
});

test('an accepted briefing resumes its same identity even when missed-occurrence catch-up is disabled', async (t) => {
  const f = fixture(t);
  f.deps.resumable = (job) => job.id === 'builtin:briefing';
  f.service.registerBuiltin('builtin:briefing', 'Briefing', { ...input().schedule, frequency: 'daily' });
  f.store.saveRun({ id: 'accepted', jobId: 'builtin:briefing', jobName: 'Briefing', stage: 'builtin', trigger: 'scheduled', status: 'running', startedAt: '2026-09-18T10:00:00.000Z', summary: 'Saved answer', feedback: [], directions: [], workflow: { version: 1, attempts: 1, steps: [], possibleAdditionalCost: false } });
  const restarted = new AutomationService(f.deps);
  restarted.tick();
  restarted.tick();
  await settle();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.id, 'accepted');
  assert.equal(f.store.run('accepted').workflow?.attempts, 2);
});


test('update pause leaves scheduled occurrences untouched and resume starts them once', async (t) => {
  let finish!: () => void;
  const completion = new Promise<void>((resolve) => { finish = resolve; });
  const f = fixture(t, async (_job, _run, signal) => {
    await completion;
    assert.equal(signal.aborted, false);
    return { summary: 'finished safely' };
  });
  const admission = f.deps.admission = new WorkAdmission();
  admission.resume();
  await f.service.command({ action: 'save', input: { ...input(), enabled: true } });
  f.service.start();
  const scheduled = f.store.jobs()[0]!.nextRunAt;
  await admission.pause();
  f.advance('2026-09-20T04:30:01Z');
  f.service.tick();
  assert.equal(f.store.jobs()[0]!.nextRunAt, scheduled);
  assert.equal(f.store.runs().length, 0);
  admission.resume();
  await settle();
  assert.equal(f.calls.length, 1);
  let drained = false;
  const pause = admission.pause().then(() => { drained = true; });
  await settle();
  assert.equal(drained, false);
  finish();
  await pause;
  assert.equal(f.store.runs()[0]!.status, 'completed');
  assert.equal(f.store.runs()[0]!.summary, 'finished safely');
  assert.equal(admission.activeCount, 0);
});

test('update pause rejects manual mutations but lets cancellation drain the active run', async (t) => {
  const f = fixture(t, async (_job, _run, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    return { summary: 'cancelled' };
  });
  const admission = f.deps.admission = new WorkAdmission();
  admission.resume();
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  const { runId } = await f.service.command({ action: 'run', jobId });
  await settle();
  const pause = admission.pause();
  await assert.rejects(f.service.command({ action: 'save', input: input() }), /paused/);
  await assert.rejects(f.service.command({ action: 'run', jobId }), /paused/);
  assert.equal(f.store.jobs().length, 1);
  assert.equal(f.store.runs().length, 1);
  await f.service.command({ action: 'cancel', runId });
  await pause;
  assert.equal(f.store.run(runId!).status, 'cancelled');
  await assert.rejects(f.service.command({ action: 'cancel', runId }), /paused/);
});

test('a monthly schedule runs on its day, and on the first by default', () => {
  const schedule = { frequency: 'monthly', time: '10:00', dayOfWeek: 0, everyHours: 4, timezone: 'Asia/Kolkata' } as const;
  assert.equal(
    nextOccurrence({ ...schedule, dayOfMonth: 20 }, new Date('2026-11-02T00:00:00Z')),
    '2026-11-20T04:30:00.000Z',
  );
  assert.equal(
    nextOccurrence({ ...schedule, dayOfMonth: 20 }, new Date('2026-11-20T05:00:00Z')),
    '2026-12-20T04:30:00.000Z',
  );
  assert.equal(nextOccurrence(schedule, new Date('2026-11-02T00:00:00Z')), '2026-12-01T04:30:00.000Z');
});

test('schedule edits cannot silently rebind a saved automation to a changed origin', async t => {
  const f = fixture(t);
  let origin = 'github.com/work/app';
  f.deps.repositoryOrigin = () => origin;
  const { jobId } = await f.service.command({ action: 'save', input: input() });
  origin = 'github.com/other/app';
  await f.service.command({ action: 'enable', jobId: jobId!, enabled: false });
  assert.equal(f.store.runtime.get('automation-job-origin', jobId!), 'github.com/work/app');
  await f.service.command({ action: 'save', jobId, input: input() });
  assert.equal(f.store.runtime.get('automation-job-origin', jobId!), origin);
});
