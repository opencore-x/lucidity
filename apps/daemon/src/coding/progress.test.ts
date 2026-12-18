import test from 'node:test';
import assert from 'node:assert/strict';
import { CodingProgressChecks, PROGRESS_QUIET_MS } from './progress.js';
import type { ExecutorRunInput } from '@lucidity/runtime';
const target = { id: '00000000-0000-7000-8000-000000000001', repoId: 'repo' };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('silence triggers one isolated advisory check, never a coding cancellation or replay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000;
  const events: any[] = [];
  const calls: ExecutorRunInput[] = [];
  const checks = new CodingProgressChecks(async (input) => {
    calls.push(input); return { text: JSON.stringify({ summary: 'A build may still be running; its outcome is unknown.' }) };
  }, () => now);
  const run = checks.start(target, (event) => events.push(event));
  run.event({ type: 'tool_call', phase: 'start', name: 'Build', itemId: 'build' });
  now += PROGRESS_QUIET_MS;
  t.mock.timers.tick(PROGRESS_QUIET_MS);
  await flush();
  assert.deepEqual(events.map(e => e.progress.state), ['checking', 'uncertain']);
  assert.equal(events.at(-1).notify, false, 'quiet builds never send a progress push');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.noTools, true);
  assert.equal(calls[0]!.isolateContext, true);
  assert.equal(calls[0]!.cwd, undefined);
  assert.equal(calls[0]!.resume, undefined);
  assert.equal(calls[0]!.mcp, undefined);
  now += 3 * 24 * 60 * 60_000;
  t.mock.timers.tick(3 * 24 * 60 * 60_000);
  await flush();
  assert.equal(calls.length, 1, 'one automatic assessment per quiet episode');
  await checks.check(target.id);
  assert.equal(calls.length, 2);
  assert.equal(events.at(-1).notify, false, 'manual recheck does not send another alert');
  run.event({ type: 'delta', text: 'Build finished' });
  assert.equal(events.at(-1).progress.state, 'working');
  run.close();
});

test('activity and completion discard late assessments', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const finish of [false, true]) {
    let now = 0, resolve!: (value: { text: string }) => void;
    const events: any[] = [];
    const checks = new CodingProgressChecks(() => new Promise(r => { resolve = r; }), () => now);
    const run = checks.start(target, e => events.push(e));
    now = PROGRESS_QUIET_MS;
    const pending = checks.check(target.id);
    if (finish) run.close(); else run.event({ type: 'delta', text: 'Still working' });
    resolve({ text: '{"summary":"old evidence"}' });
    await pending;
    assert.equal(events.some(e => e.progress.state === 'uncertain'), false);
    if (!finish) assert.equal(events.at(-1).progress.state, 'working');
    run.close();
  }
});

test('an unavailable assessor leaves an uncertain notice and repeated taps share one check', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0, calls = 0;
  const events: any[] = [];
  const checks = new CodingProgressChecks(async () => { calls++; return new Promise(() => {}); }, () => now);
  const run = checks.start(target, e => events.push(e));
  now = PROGRESS_QUIET_MS;
  const first = checks.check(target.id);
  assert.equal(checks.check(target.id), first);
  t.mock.timers.tick(30_000);
  await first;
  assert.equal(calls, 1);
  assert.equal(events.at(-1).progress.state, 'uncertain');
  assert.equal(events.at(-1).notify, false, 'an unavailable assessor is not an actionable alert');
  await assert.rejects(checks.check(target.id), /just checked/);
  run.close();
});

test('recent activity and actual approvals need no AI inference', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: any[] = [];
  const checks = new CodingProgressChecks(async () => { throw new Error('should not infer'); });
  const run = checks.start(target, e => events.push(e));
  await checks.check(target.id);
  assert.equal(events.at(-1).progress.state, 'working');
  run.approval(true);
  assert.equal(events.at(-1).progress.state, 'needs_input');
  assert.equal(events.at(-1).notify, true, 'real approval requests still notify');
  await checks.check(target.id);
  assert.equal(events.at(-1).notify, false);
  run.approval(false);
  assert.equal(events.at(-1).progress.state, 'working');
  run.close();
  await assert.rejects(checks.check(target.id), /ended/);
});

test('quiet checks use the verified workspace and stop before generation when its origin changes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const calls: ExecutorRunInput[] = [];
  const checks = new CodingProgressChecks(async input => {
    calls.push(input);
    return { text: '{"summary":"still running"}' };
  }, () => now);
  let changed = false;
  const run = checks.start(target, () => {}, () => {
    if (changed) throw Error('Git origin changed');
    return '/linked/tree';
  });
  now += PROGRESS_QUIET_MS;
  await checks.check(target.id);
  assert.equal(calls[0]?.cwd, '/linked/tree');
  assert.equal(calls[0]?.isolateContext, true);
  changed = true;
  now += PROGRESS_QUIET_MS;
  await checks.check(target.id);
  assert.equal(calls.length, 1);
  run.close();
});
