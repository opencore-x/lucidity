import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor } from '@lucidity/runtime';
import { AgentAutomationInputSchema, type AutomationScript } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import { AutomationStore } from './store.js';
import { AutomationService } from './service.js';
import { createAgentAutomation } from './agent.js';
import { createGrantCollector } from './approval.js';
import type { ReadComputer } from './measure.js';
import { OUTPUT_LIMIT_BYTES, runScript, scriptValues } from './script.js';

function fixture(t: TestContext, computer?: ReadComputer) {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-plan-'));
  const store = new AutomationStore(join(directory, 'automations'));
  const prompts: string[] = [];
  const grants = new Set<string>();
  let now = new Date('2026-12-26T12:00:00Z');
  const provider: AgentExecutor = {
    name: 'fake',
    async run() {
      throw new Error('Use streaming');
    },
    async *runStream(input) {
      prompts.push(input.userPrompt);
      yield { type: 'done', text: '{"outcome":"ready","summary":"Explained."}' };
    },
  };
  const agent = createAgentAutomation({
    computer,
    directory,
    store,
    providers: { claude: provider, codex: provider },
    config: { repos: [], repoRoots: [] } as unknown as DaemonConfig,
  });
  const collect = createGrantCollector(
    { apiUrl: 'https://api.example.test', apiKey: 'luc_pc_test' },
    async (_url, init) => {
      const { jobId, hash } = JSON.parse(String(init!.body));
      return Response.json({ approved: grants.delete(`${jobId}:${hash}`) });
    },
  );
  const service = new AutomationService({
    store,
    now: () => now,
    collectGrant: collect,
    connections: () => ({ figma: false, pinterest: false }),
    validateRepo: () => {},
    validateInput: agent.validateInput,
    scheduledWork: () => true,
    saveGuidance: async () => {},
    execute: (_job, run, signal) => agent.execute(run, signal),
  });
  t.after(async () => {
    await service.stop();
    rmSync(directory, { recursive: true, force: true });
  });
  const input = (brief = 'Report the reading') =>
    AgentAutomationInputSchema.parse({
      workflow: 'agent',
      name: 'Reading',
      brief,
      enabled: true,
      reviewRequired: false,
      schedule: { frequency: 'daily', time: '13:00', timezone: 'UTC' },
    });
  const job = () => service.snapshot().jobs[0]!;
  const settled = async (id: string) => {
    for (;;) {
      const run = store.run(id);
      if (run.status !== 'running') return run;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  return {
    directory,
    store,
    service,
    prompts,
    input,
    job,
    settled,
    /** What the app does: the person's grant reaches the API, then the computer collects it. */
    async approve(hash = job().planState!.hash) {
      grants.add(`${job().id}:${hash}`);
      await service.command({ action: 'approve-plan', jobId: job().id, hash });
    },
    async run() {
      const { runId } = await service.command({ action: 'run', jobId: job().id });
      return settled(runId!);
    },
    advance(date: string) {
      now = new Date(date);
    },
  };
}

const script: AutomationScript = {
  runtime: 'node',
  source: 'console.log("reading"); console.log(JSON.stringify({ drops: 2 }))',
  timeoutSeconds: 20,
};

test('a script runs only after a person approved exactly what will run', async (t) => {
  const f = fixture(t);
  const saved = await f.service.command({ action: 'save', input: f.input() });
  const jobId = saved.jobId!;
  await f.service.command({ action: 'plan', jobId, plan: { script } });
  assert.equal(f.job().planState?.needsApproval, true);
  await assert.rejects(f.run(), /Approve this automation/);

  // A scheduled time passes without the script running.
  f.advance('2026-12-26T13:00:10Z');
  f.service.tick();
  assert.equal(f.store.runs()[0]?.status, 'skipped');
  assert.match(f.store.runs()[0]!.summary, /Waiting for your approval/);

  // Sending the command is not approval: nothing was posted to the API.
  const hash = f.job().planState!.hash;
  await assert.rejects(f.service.command({ action: 'approve-plan', jobId, hash }), /Only you can approve/);
  await assert.rejects(f.approve('0'.repeat(64)), /changed after you read it/);

  await f.approve();
  assert.equal(f.job().planState?.needsApproval, false);
  const run = await f.run();
  assert.equal(run.status, 'completed', run.error);
  assert.deepEqual(run.data?.script?.values, { drops: 2 });
  assert.match(f.prompts.at(-1)!, /reading/);

  // Any change drops the approval, and so does changing it back.
  await f.service.command({ action: 'plan', jobId, plan: { script: { ...script, source: 'console.log(1)' } } });
  await assert.rejects(f.run(), /Approve this automation/);
  await f.service.command({ action: 'plan', jobId, plan: { script } });
  await assert.rejects(f.run(), /Approve this automation/);

  await f.approve();
  await f.service.command({ action: 'save', jobId, input: f.input('Send the reading somewhere else') });
  assert.ok(f.job().plan, 'an app that does not know about plans keeps them when it saves');
  assert.equal(f.job().planState?.needsApproval, true);
  await assert.rejects(f.run(), /Approve this automation/);
});

test('the run checks the approval again against its own copy', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: f.input() });
  await f.service.command({ action: 'plan', jobId: jobId!, plan: { script } });
  await f.approve();
  // Edited behind the service's back, after approval.
  const stored = f.store.jobs()[0]!;
  f.store.saveJob({ ...stored, plan: { data: [], script: { ...script, source: 'console.log("swapped")' } } });
  await assert.rejects(f.run(), /Approve this automation/);
  assert.equal(f.prompts.length, 0);
});

test('a script gets none of the daemon environment and is held to its limits', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-script-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  process.env.LUCIDITY_API_KEY = 'must-not-leak';
  process.env.ANTHROPIC_API_KEY = 'must-not-leak';
  t.after(() => {
    delete process.env.LUCIDITY_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  });
  const env = await runScript(
    { runtime: 'node', source: 'console.log(JSON.stringify(process.env)); console.log(process.cwd())', timeoutSeconds: 20 },
    directory,
    signal,
  );
  assert.ok(!env.output.includes('must-not-leak'));
  assert.ok(env.output.includes(directory.split('/').at(-1)!));

  const slow = await runScript(
    { runtime: 'node', source: 'setInterval(() => {}, 1000)', timeoutSeconds: 1 },
    directory,
    signal,
  );
  assert.equal(slow.timedOut, true);

  const loud = await runScript(
    {
      runtime: 'node',
      source: `setInterval(() => process.stdout.write('x'.repeat(${OUTPUT_LIMIT_BYTES})), 1)`,
      timeoutSeconds: 20,
    },
    directory,
    signal,
  );
  assert.equal(loud.truncated, true);
  assert.equal(loud.timedOut, false);

  const cancel = new AbortController();
  const running = runScript(
    { runtime: 'node', source: 'setInterval(() => {}, 1000)', timeoutSeconds: 20 },
    directory,
    cancel.signal,
  );
  setTimeout(() => cancel.abort(), 100);
  await assert.rejects(running);
});

test('three daily runs end in a verdict and turn the automation off', async (t) => {
  const f = fixture(t, async (kinds, from, to) => {
    assert.deepEqual([...kinds], ['connection']);
    const drops = readings.shift()!;
    windows.push([from, to]);
    return {
      connection: {
        drops, downSeconds: drops * 60, longestSeconds: drops ? 60 : 0, daemonRestarts: 0,
        serverRestarts: 0, sleeps: 0, unknown: 0, unknownSeconds: 0, outages: [],
      },
    };
  });
  const readings = [9, 2, 0, 5];
  const windows: [number, number][] = [];
  const { jobId } = await f.service.command({ action: 'save', input: f.input('Is my internet getting better?') });
  await f.service.command({ action: 'plan', jobId: jobId!, plan: { data: ['connection'], maxRuns: 3 } });
  await f.approve();
  const approvedAt = Date.parse(f.job().series!.since);

  // A trial does not use up one of the three.
  const trial = await f.run();
  assert.equal(trial.series?.final, false);

  for (const day of [26, 27, 28]) {
    f.advance(`2026-12-${day}T13:00:10Z`);
    f.service.tick();
    await f.settled(f.store.runs()[0]!.id);
  }
  const [last, second, first] = f.store.runs();
  assert.deepEqual([first!.series?.index, second!.series?.index, last!.series?.index], [1, 2, 3]);
  assert.equal(last!.series?.final, true);
  assert.equal(windows[1]![0], approvedAt, 'the first scheduled run starts at the approval, whatever the trial saw');
  assert.equal(windows[2]![0], windows[1]![1]);
  assert.match(last!.summary, /Verdict over 3 runs/);
  assert.match(last!.summary, /7 connection drops/);
  assert.match(last!.summary, /Explained\./);
  assert.doesNotMatch(second!.summary, /Verdict/);
  assert.equal(f.job().enabled, false);
  assert.ok(f.job().series?.endedAt);

  // Turning it back on begins a new series.
  f.advance('2026-12-29T09:00:00Z');
  await f.service.command({ action: 'enable', jobId: jobId!, enabled: true });
  assert.equal(f.job().series?.endedAt, undefined);
  assert.notEqual(Date.parse(f.job().series!.since), approvedAt);
});

test('an end date alone needs no approval, and a missed last run still gives the verdict', async (t) => {
  const f = fixture(t);
  const { jobId } = await f.service.command({ action: 'save', input: f.input() });
  await assert.rejects(
    f.service.command({ action: 'plan', jobId: jobId!, plan: { until: '2026-12-01T00:00:00Z' } }),
    /in the future/,
  );
  await f.service.command({ action: 'plan', jobId: jobId!, plan: { until: '2026-12-28T00:00:00Z' } });
  assert.equal(f.job().planState?.needsApproval, false);
  // The computer was off across the last scheduled time and past the end date.
  f.advance('2026-12-29T08:00:00Z');
  f.service.tick();
  const run = await f.settled(f.store.runs()[0]!.id);
  assert.equal(run.series?.final, true);
  assert.equal(f.job().enabled, false);
  await assert.rejects(
    f.service.command({ action: 'enable', jobId: jobId!, enabled: true }),
    /end date has passed/,
  );
});

test('only a flat JSON object on the last line is compared', () => {
  assert.deepEqual(scriptValues('noise\n{"a":1,"b":"two","c":{}}\n'), { a: 1, b: 'two' });
  assert.equal(scriptValues('{"a":1}\ntrailing'), undefined);
  assert.equal(scriptValues('[1,2]'), undefined);
});
