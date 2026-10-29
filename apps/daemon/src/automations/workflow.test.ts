import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AutomationRun } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import { AutomationStore } from './store.js';
import { SavedWorkflow } from './workflow.js';
import { runBriefing } from '../jobs/briefing.js';

function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'saved-workflow-'));
  let store = new AutomationStore(dir);
  t.after(() => { store.runtime.close(); rmSync(dir, { recursive: true, force: true }); });
  const run: AutomationRun = { id: 'run', jobId: 'builtin:briefing', jobName: 'Briefing', stage: 'builtin', trigger: 'scheduled', status: 'running', startedAt: '2026-10-06T10:00:00.000Z', summary: '', directions: [], feedback: [], workflow: { version: 1, attempts: 1, steps: [], possibleAdditionalCost: false } };
  store.saveRun(run);
  return { dir, get store() { return store; }, reopen() { store.runtime.close(); store = new AutomationStore(dir); } };
}

test('every completed boundary survives restart without repeating saved work', async (t) => {
  const f = fixture(t);
  const effects: string[] = [];
  for (const key of ['Collect context', 'Generate briefing', 'Save briefing', 'Deliver notification', 'Reflect', 'Update memory']) {
    const workflow = new SavedWorkflow(f.store, 'run');
    await workflow.step(key, 'retry', () => { effects.push(key); return { text: key }; });
    f.reopen();
    await new SavedWorkflow(f.store, 'run').step(key, 'effect', () => assert.fail('a completed step cannot execute again'));
  }
  assert.equal(effects.length, 6);
  assert.equal(f.store.run('run').workflow?.steps.length, 6);
});

test('uncertain pure generation retries at most three times and reports possible extra cost', async (t) => {
  const f = fixture(t);
  let calls = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(new SavedWorkflow(f.store, 'run').step('Generate briefing', 'retry', () => { calls++; throw new Error('interrupted model'); }), /interrupted model/);
    f.reopen();
  }
  await assert.rejects(new SavedWorkflow(f.store, 'run').step('Generate briefing', 'retry', () => { calls++; return {}; }), /three-attempt/);
  assert.equal(calls, 3);
  assert.equal(f.store.run('run').workflow?.possibleAdditionalCost, true);
});

test('briefing reuses generation and preserves one artifact when delivery happened without a receipt', async (t) => {
  const f = fixture(t);
  const context = { tasks: [], flagged: [], user: { name: 'Test' }, persona: 'Be concise', startedAt: '2026-10-06T10:00:00.000Z', reflect: false, vaultPath: join(f.dir, 'vault'), delivery: 'test', withBoard: false };
  await new SavedWorkflow(f.store, 'run').step('Collect context', 'retry', () => context);
  let generations = 0, deliveries = 0;
  const executor = { name: 'test', run: async (input: { noTools?: boolean }) => { assert.equal(input.noTools, true); generations++; return { text: 'Saved briefing', costUsd: 0.01 }; } };
  const delivery = { name: 'test', deliver: async () => { deliveries++; } };
  const original = f.store.runtime.set.bind(f.store.runtime);
  f.store.runtime.set = (bucket, id, value: any) => {
    if (bucket === 'workflow-steps' && value.steps.some((s: any) => s.key === 'Deliver notification' && s.status === 'completed')) throw new Error('crash after delivery');
    original(bucket, id, value);
  };
  await assert.rejects(runBriefing({} as DaemonConfig, executor, delivery, undefined, new SavedWorkflow(f.store, 'run')), /crash after delivery/);
  f.reopen();
  await assert.rejects(runBriefing({} as DaemonConfig, executor, delivery, undefined, new SavedWorkflow(f.store, 'run')), /may already have happened/);
  assert.equal(generations, 1);
  assert.equal(deliveries, 1);
  const artifacts = readdirSync(join(context.vaultPath, 'sessions'));
  assert.deepEqual(artifacts, ['run-briefing.md']);
  assert.match(readFileSync(join(context.vaultPath, 'sessions', artifacts[0]!), 'utf8'), /Saved briefing/);
  assert.equal(f.store.run('run').summary, 'Saved briefing');
  assert.equal(f.store.run('run').workflow?.steps.find((s) => s.key === 'Deliver notification')?.status, 'uncertain');
});

test('cancellation, storage failure and incompatible checkpoints prevent effects', async (t) => {
  const f = fixture(t);
  f.store.saveRun({ ...f.store.run('run'), cancelRequested: true });
  await assert.rejects(new SavedWorkflow(f.store, 'run').step('Deliver notification', 'effect', () => assert.fail('cancelled')), /stopped/);
  f.store.saveRun({ ...f.store.run('run'), cancelRequested: false });
  f.store.runtime.set('workflow-steps', 'run', { version: 99, steps: [] });
  assert.throws(() => new SavedWorkflow(f.store, 'run'), /incompatible/);
  f.store.runtime.set('workflow-steps', 'run', { version: 1, steps: [] });
  f.store.runtime.set = () => { throw new Error('disk full'); };
  await assert.rejects(new SavedWorkflow(f.store, 'run').step('Deliver notification', 'effect', () => assert.fail('disk failure must prevent effect')), /disk full/);
});

test('generation after a saved collection rechecks corrected and forgotten memory', async t => {
  const f = fixture(t);
  await new SavedWorkflow(f.store, 'run').step('Collect context', 'retry', () => ({
    tasks: [], flagged: [], user: { name: 'Test' }, persona: 'Be concise',
    memory: 'Forgotten preference', recall: 'Deleted evidence', notes: '',
    startedAt: '2026-10-06T10:00:00Z', vaultPath: join(f.dir, 'vault'), delivery: 'test', withBoard: false,
  }));
  await runBriefing({} as DaemonConfig, { name: 'fixture', run: async input => {
    assert.doesNotMatch(JSON.stringify(input), /Forgotten preference|Deleted evidence/);
    assert.match(JSON.stringify(input), /Corrected preference/);
    return { text: 'Current briefing' };
  } }, { name: 'test', deliver: async () => {} }, undefined, new SavedWorkflow(f.store, 'run'),
  async () => 'Corrected preference', async () => undefined);
});

test('resumed legacy reflection checkpoints cannot promote a generated briefing into memory', async (t) => {
  const f = fixture(t);
  const vaultPath = join(f.dir, 'vault');
  await new SavedWorkflow(f.store, 'run').step('Collect context', 'retry', () => ({ tasks: [], flagged: [], user: { name: 'Test' }, persona: 'Be concise', memory: '- Original fact', startedAt: '2026-10-06T10:00:00.000Z', reflect: true, vaultPath, delivery: 'test', withBoard: false }));
  let calls = 0;
  const executor = { name: 'test', run: async () => {
    calls++;
    return { text: calls === 1 ? 'Briefing' : '- Learned fact' };
  } };
  await runBriefing({} as DaemonConfig, executor, { name: 'test', deliver: async () => {} }, undefined, new SavedWorkflow(f.store, 'run'));
  assert.equal(calls, 1);
  assert.equal(existsSync(join(vaultPath, 'MEMORY.md')), false);
});
