import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AutomationRun } from '@lucidity/shared';
import { AutomationStore } from './store.js';
import { SavedWorkflow, WorkflowInterrupted } from './workflow.js';

const steps = ['Collect context', 'Generate briefing', 'Save briefing', 'Publish board', 'Deliver notification', 'Reflect', 'Update memory'];
const effect = (key: string) => ['Deliver notification', 'Update memory'].includes(key);
const run: AutomationRun = { id: 'run', jobId: 'builtin:briefing', jobName: 'Briefing', stage: 'builtin', trigger: 'scheduled', status: 'running', startedAt: '2026-10-06T10:00:00.000Z', summary: '', directions: [], feedback: [], workflow: { version: 1, attempts: 1, steps: [], possibleAdditionalCost: false } };

// This subprocess-heavy suite has a separate file-level budget in test:crash.
// Each child still has a 10-second timeout.
// Kill at each journal transition, immediately before COMMIT or immediately after it.
// Side effects have their own file so the next process can prove whether they repeated.
for (const key of steps) for (const status of ['running', 'completed']) for (const boundary of ['before', 'after'])
  test(`SIGKILL ${boundary} ${key} ${status} commit`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lucid-workflow-crash-'));
    let store = new AutomationStore(dir);
    try {
      store.saveRun(run);
      const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
        import { AutomationStore } from ${JSON.stringify(new URL('./store.ts', import.meta.url).href)};
        import { SavedWorkflow } from ${JSON.stringify(new URL('./workflow.ts', import.meta.url).href)};
        import { appendFileSync } from 'node:fs';
        const store = new AutomationStore(${JSON.stringify(dir)});
        const transaction = store.runtime.transaction.bind(store.runtime);
        const target = () => store.runtime.get('workflow-steps', 'run')?.steps.some((step) => step.key === ${JSON.stringify(key)} && step.status === ${JSON.stringify(status)});
        store.runtime.transaction = (action) => {
          const result = transaction(() => {
            const result = action();
            if (${JSON.stringify(boundary)} === 'before' && target()) process.kill(process.pid, 'SIGKILL');
            return result;
          });
          if (${JSON.stringify(boundary)} === 'after' && target()) process.kill(process.pid, 'SIGKILL');
          return result;
        };
        const workflow = new SavedWorkflow(store, 'run');
        for (const key of ${JSON.stringify(steps)}) await workflow.step(key, ['Deliver notification', 'Update memory'].includes(key) ? 'effect' : 'retry', () => {
          appendFileSync(${JSON.stringify(join(dir, 'effects'))}, key + '\\n');
          return { text: key };
        });
      `], { timeout: 10_000, encoding: 'utf8' });
      assert.equal(child.signal, 'SIGKILL', child.stderr);
      store.runtime.close();
      store = new AutomationStore(dir);
      const before = existsSync(join(dir, 'effects')) ? readFileSync(join(dir, 'effects'), 'utf8').trim().split('\n') : [];
      const completed = store.run('run').workflow!.steps.filter((step) => step.status === 'completed').map((step) => step.key);
      const unfinishedEffect = effect(key) && ((status === 'running' && boundary === 'after') || (status === 'completed' && boundary === 'before'));
      const resume = async () => {
        const workflow = new SavedWorkflow(store, 'run');
        for (const name of steps) await workflow.step(name, effect(name) ? 'effect' : 'retry', () => {
          appendFileSync(join(dir, 'effects'), name + '\n');
          return { text: name };
        });
      };
      if (unfinishedEffect) await assert.rejects(resume(), WorkflowInterrupted);
      else await resume();
      const after = existsSync(join(dir, 'effects')) ? readFileSync(join(dir, 'effects'), 'utf8').trim().split('\n') : [];
      for (const name of completed) assert.equal(after.filter((step) => step === name).length, 1, `${name} reused`);
      for (const name of steps.filter(effect)) assert.ok(after.filter((step) => step === name).length <= 1, `${name} cannot repeat`);
      if (unfinishedEffect) {
        assert.deepEqual(after, before);
        assert.equal(store.run('run').workflow?.steps.find((step) => step.key === key)?.status, 'uncertain');
      }
    } finally { store.runtime.close(); rmSync(dir, { recursive: true, force: true }); }
  });
