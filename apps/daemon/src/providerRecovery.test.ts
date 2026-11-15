import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { HealthAwareExecutor, OwnedExecutor, ExecutionOwnership, type AgentExecutor, type ExecutorRunInput } from '@lucidity/runtime';
import { TurnLogStore } from './turnLog.js';
import { RecoveryExecutor, recoverProviderRuns, type SavedProviderRun } from './providerRecovery.js';
import { DurableTurnQueue } from './room/turnQueue.js';
import { LaneQueue } from './queue.js';

function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-recovery-'));
  let logs = new TurnLogStore({ dir });
  t.after(() => { logs.close(); rmSync(dir, { recursive: true, force: true }); });
  const request = { id: uuidv7(), kind: 'code' as const, repoId: 'repo', workerId: uuidv7(), senderKind: 'human' as const, prompt: 'edit', stream: true, queue: true };
  logs.runtime.accept(request, { request, state: 'running' });
  return { dir, request, get logs() { return logs; }, reopen() { logs.close(); logs = new TurnLogStore({ dir }); } };
}
const neverRun: AgentExecutor = { name: 'test', run: async () => { throw new Error('must not run inference'); } };

test('usage reaches the provider through the production executor wrappers without inference', async () => {
  const usage = { provider: 'codex' as const, status: 'available' as const, sampledAt: new Date().toISOString(), windows: [] };
  const executor = new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor({ ...neverRun, usage: async () => usage }, 'codex'), 'codex', new ExecutionOwnership()));
  assert.deepEqual(await executor.usage(), usage);
});

test('MCP discovery traverses the production wrappers and shares only in-flight work', async () => {
  const servers = [{ name: 'Lucidity', status: 'connected' as const, toolCount: 48 }];
  const inputs: unknown[] = [];
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const executor = new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor({ ...neverRun,
    mcpStatus: async input => { inputs.push(input); await pending; return servers; },
  }, 'codex'), 'codex', new ExecutionOwnership()));
  const input = { cwd: '/worktree', permissionMode: 'auto' as const };
  const first = executor.mcpStatus(input);
  const duplicate = executor.mcpStatus(input);
  const other = executor.mcpStatus({ ...input, cwd: '/other' });
  assert.equal(inputs.length, 2);
  resolve();
  assert.deepEqual(await first, servers);
  assert.deepEqual(await duplicate, servers);
  await other;
  await executor.mcpStatus(input);
  assert.equal(inputs.length, 3);
  assert.deepEqual(executor.health(), { auth: 'unknown', allowance: 'unknown' });
});

for (const provider of ['claude', 'codex'] as const) for (const boundary of ['native-complete', 'receipt-committed'])
  test(`${provider} SIGKILL at ${boundary} recovers only retained evidence`, async (t) => {
    const f = fixture(t);
    const receipt = join(f.dir, 'native-result.json');
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      import { TurnLogStore } from ${JSON.stringify(new URL('./turnLog.ts', import.meta.url).href)};
      import { RecoveryExecutor } from ${JSON.stringify(new URL('./providerRecovery.ts', import.meta.url).href)};
      import { writeFileSync } from 'node:fs';
      const logs = new TurnLogStore({ dir: ${JSON.stringify(f.dir)} });
      const native = { name: 'fixture', async *runStream(input) {
        input.onRecovery({ sessionId: 'session', turnId: 'turn', pid: process.pid });
        writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({ text: 'Confirmed answer' }));
        if (${JSON.stringify(boundary)} === 'native-complete') process.kill(process.pid, 'SIGKILL');
        yield { type: 'done', text: 'Confirmed answer' };
      } };
      for await (const event of new RecoveryExecutor(native, ${JSON.stringify(provider)}, logs.runtime).runStream({ requestId: ${JSON.stringify(f.request.id)}, userPrompt: 'test' }))
        if (event.type === 'done') process.kill(process.pid, 'SIGKILL');
    `], { timeout: 10_000, encoding: 'utf8' });
    assert.equal(child.signal, 'SIGKILL', child.stderr);
    f.reopen();
    const inspection: AgentExecutor = { ...neverRun, inspect: async () => ({ status: 'completed', result: JSON.parse(readFileSync(receipt, 'utf8')) }) };
    // The pinned Claude API cannot read a terminal result from native history.
    await recoverProviderRuns(f.logs, { claude: neverRun, codex: inspection });
    f.logs.reconcile(() => false);
    const terminal = f.logs.read(f.request.id).frames.at(-1);
    if (boundary === 'receipt-committed' || provider === 'codex') assert.equal(terminal?.text, 'Confirmed answer');
    else assert.equal(terminal?.code, 'interrupted_unknown');
    const before = f.logs.read(f.request.id);
    await recoverProviderRuns(f.logs, { claude: neverRun, codex: inspection });
    assert.deepEqual(f.logs.read(f.request.id), before);
  });

for (const provider of ['claude', 'codex'] as const) test(`${provider} completion receipt survives death before publication and recovers once`, async (t) => {
  const f = fixture(t);
  const fake: AgentExecutor = { ...neverRun, async *runStream(input: ExecutorRunInput) {
    input.onRecovery?.({ sessionId: 'native-session', turnId: 'native-turn', pid: 9999 });
    yield { type: 'done', text: 'Saved answer', sessionId: 'native-session' };
  } };
  const executor = new RecoveryExecutor(fake, provider, f.logs.runtime);
  for await (const event of executor.runStream({ requestId: f.request.id, userPrompt: 'edit' })) {
    assert.equal(event.type, 'done'); // Simulated crash before any consumer publishes it.
  }
  f.reopen();
  await recoverProviderRuns(f.logs, { claude: neverRun, codex: neverRun }, () => false);
  await recoverProviderRuns(f.logs, { claude: neverRun, codex: neverRun }, () => false);
  const frames = f.logs.read(f.request.id).frames;
  assert.equal(frames.filter((frame) => frame.type === 'done').length, 1);
  assert.equal(frames.at(-1)?.text, 'Saved answer');
  const queue = new DurableTurnQueue({ dir: f.logs.queueDirectory(), logs: f.logs, lanes: new LaneQueue(), sendRaw() {}, execute: async () => { assert.fail('must not rerun'); } });
  assert.equal(queue.owns(f.request.id), false);
  queue.stop();
  assert.equal(f.logs.runtime.accept(f.request).duplicate, true);
});

test('native inspection recovers only proven outcomes and preserves an existing unknown terminal', async (t) => {
  const f = fixture(t);
  const saved: SavedProviderRun = { version: 1, provider: 'codex', requestId: f.request.id, ownerPid: 99, sessionId: 'native', turnId: 'turn' };
  f.logs.runtime.set('provider-runs', f.request.id, saved);
  f.logs.reconcile(() => false);
  const before = f.logs.read(f.request.id);
  let inspections = 0;
  const inspector = { ...neverRun, inspect: async () => { inspections++; return { status: 'completed' as const, result: { text: 'Native answer' } }; } };
  await recoverProviderRuns(f.logs, { claude: neverRun, codex: inspector }, () => false);
  assert.equal(inspections, 1);
  assert.deepEqual(f.logs.read(f.request.id), before);
  assert.equal(f.logs.runtime.get<any>('reconciliation', f.request.id)?.result.text, 'Native answer');
});

test('live prior owner prevents inspection and startup admission', async (t) => {
  const f = fixture(t);
  f.logs.runtime.set('provider-runs', f.request.id, { version: 1, provider: 'codex', requestId: f.request.id, ownerPid: 99, pid: 100 });
  const inspector = { ...neverRun, inspect: async () => { assert.fail('must not inspect a live writer'); } };
  await assert.rejects(recoverProviderRuns(f.logs, { claude: inspector, codex: inspector }, (pid) => pid === 100), /still running/);
  assert.equal(f.logs.read(f.request.id).terminated, false);
});

test('missing result during streaming or approval remains unknown without a second inference', async (t) => {
  const f = fixture(t);
  f.logs.runtime.set('provider-runs', f.request.id, { version: 1, provider: 'claude', requestId: f.request.id, ownerPid: 99, sessionId: 'native' });
  f.logs.append(f.request.id, { type: 'delta', text: 'partial' });
  f.logs.append(f.request.id, { type: 'approval_request', approvalId: 'expired' });
  await recoverProviderRuns(f.logs, { claude: neverRun, codex: neverRun }, () => false);
  f.logs.reconcile(() => false);
  assert.equal(f.logs.read(f.request.id).frames.at(-1)?.code, 'interrupted_unknown');
  assert.equal(f.logs.runtime.get<any>('reconciliation', f.request.id)?.status, 'unsupported');
});

test('failed initial evidence write prevents provider execution', async (t) => {
  const f = fixture(t);
  const executor = new RecoveryExecutor({ ...neverRun, async *runStream() { assert.fail('must not execute'); } }, 'claude', f.logs.runtime);
  f.logs.runtime.set = () => { throw new Error('disk full'); };
  await assert.rejects(async () => { for await (const _ of executor.runStream({ requestId: f.request.id, userPrompt: 'edit' })) {} }, /disk full/);
});


test('image steering reaches the provider through every production wrapper', async () => {
  const calls: unknown[] = [];
  const executor = new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor({
    ...neverRun, steer: async (...args) => { calls.push(args); },
  }, 'codex'), 'codex', new ExecutionOwnership()));
  const images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
  await executor.steer('active', 'Look here', images);
  assert.deepEqual(calls, [['active', 'Look here', images]]);
});
