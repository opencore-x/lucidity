import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AutomationJob, AutomationRun } from '@lucidity/shared';
import { AutomationStore } from './store.js';
const at = '2026-10-06T10:00:00.000Z';
const job: AutomationJob = { id: 'builtin:briefing', name: 'Briefing', kind: 'builtin', enabled: true, catchUp: 'skip', schedule: { frequency: 'daily', time: '10:00', timezone: 'UTC', dayOfWeek: 0, everyHours: 4 }, nextRunAt: at, createdAt: at, updatedAt: at };
const run: AutomationRun = { id: 'run', jobId: job.id, jobName: job.name, stage: 'builtin', trigger: 'scheduled', status: 'running', startedAt: at, summary: '', directions: [], feedback: [] };

test('legacy jobs and history migrate once without losing settings', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'automation-migrate-'));
  mkdirSync(join(dir, 'runs'));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job]));
  writeFileSync(join(dir, 'runs', 'run.json'), JSON.stringify(run));
  const store = new AutomationStore(dir);
  assert.deepEqual(store.jobs(), [job]);
  assert.deepEqual(store.runs(), [run]);
  store.saveJob({ ...job, enabled: false });
  store.runtime.close();
  const reopened = new AutomationStore(dir);
  t.after(() => { reopened.runtime.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal(reopened.jobs()[0]?.enabled, false);
});

test('occurrence admission rolls back either write and rejects duplicate concurrent claims', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'automation-admit-'));
  const store = new AutomationStore(dir);
  const other = new AutomationStore(dir);
  t.after(() => { store.runtime.close(); other.runtime.close(); rmSync(dir, { recursive: true, force: true }); });
  store.saveJob(job);
  const claim = { occurrence: at, job: { ...job, nextRunAt: '2026-10-07T10:00:00.000Z' } };
  const save = store.saveRun.bind(store);
  store.saveRun = () => { throw new Error('disk failure before run write'); };
  assert.throws(() => store.admit(run, claim), /disk failure/);
  assert.equal(store.jobs()[0]?.nextRunAt, at);
  assert.equal(store.runs().length, 0);
  store.saveRun = save;
  assert.equal(store.admit(run, claim), true);
  assert.equal(other.admit({ ...run, id: 'duplicate' }, claim), false);
  assert.equal(other.runs().length, 1);
  assert.equal(other.jobs()[0]?.nextRunAt, claim.job.nextRunAt);
});
