import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { CodeRequestSchema, TurnReplay, codeReceiptDecision, type CodeRequest, type WorkspaceRun, type WorkspaceSnapshot } from '../../packages/shared/src/index.js';
import { mergeRun } from '../../apps/desktop/src/conversation.js';
import { recoverOrSendCode } from '../../apps/mobile/lib/savedCodeDelivery.js';
import { workerRunMessages } from '../../apps/mobile/lib/workerHistory.js';
import { assertWorkspaceIsolation } from './scope.js';
import { OutboxRejected, type OutboxItem } from '../../apps/mobile/lib/outbox.js';

const faults = ['ack', 'precommit', 'reorder', 'duplicate', 'reconnect', 'stale-history', 'identity', 'revision',
  'uncertain', 'wrong-receipt'] as const;
type Fault = typeof faults[number];
type Receipt = WorkspaceSnapshot['delivery'];
type Frame = Record<string, unknown> & { seq: number; requestId: string; workerId: string };
const digest = (wire: CodeRequest) => createHash('sha256').update(JSON.stringify(wire)).digest('hex');
const idFor = (value: number) => `01900000-0000-7000-8000-${value.toString(16).padStart(12, '0')}`;

function random(seed: number) {
  let value = seed >>> 0;
  return (length: number) => {
    value = (value + 0x9e3779b9) >>> 0;
    let word = Math.imul(value ^ value >>> 16, 0x21f0aaad);
    word = Math.imul(word ^ word >>> 15, 0x735a2d97);
    return ((word ^ word >>> 15) >>> 0) % length;
  };
}

function shuffle<T>(rows: readonly T[], pick: ReturnType<typeof random>) {
  const result = [...rows];
  for (let i = result.length - 1; i > 0; i--) {
    const next = pick(i + 1);
    [result[i], result[next]] = [result[next]!, result[i]!];
  }
  return result;
}

async function scenario(seed: number, index: number) {
  const fault: Fault = faults[index % faults.length]!;
  const sender = Math.floor(index / faults.length) % 2 ? 'mobile' : 'desktop';
  const pick = random((seed + index) >>> 0);
  const lanes = pick(2) ? 8 : 1;
  const ledger = new Map<string, CodeRequest>();
  const starts: string[] = [];
  let retries = 0, reviewed = 0, completed = 0, uncertain = 0, projectedPeers = 0;
  let interleavedStreams = 0, modeledForeignFrames = 0, modeledAbsenceChecks = 0, desktopStaleMerges = 0;
  const rejected = fault === 'identity' || fault === 'revision' || fault === 'wrong-receipt';
  const turns = Array.from({ length: lanes * 2 }, (_, slot) => {
    const workerId = idFor(slot % lanes + 1);
    const request = CodeRequestSchema.parse({ id: idFor(100 + slot), repoId: 'fixture', workerId,
      kind: 'code', senderKind: 'human', prompt: `Fixture ${slot}`, queue: true, stream: true,
      expectedConversationRevision: '0' });
    return { request, item: { id: request.id, key: `worker:${workerId}`, computerId: 'original',
      text: request.prompt, createdAt: slot } as OutboxItem };
  });

  for (const { request, item } of turns) {
    let writes = 0, bound = true, recovered = 0, receipts = 0;
    // Ledger commits and fault boundaries are modeled. Receipt handling uses the
    // real mobile recovery function and the shared Desktop decision function.
    const receipt = (): Receipt => {
      receipts++;
      const saved = ledger.get(request.id);
      if (fault === 'wrong-receipt') return { requestId: idFor(999), state: 'missing', revision: '0' };
      if (fault === 'identity') bound = false; // Switch after the query starts, before it resolves.
      return saved ? { requestId: saved.id, state: 'accepted', revision: '0', requestDigest: digest(saved) }
        : { requestId: request.id, state: 'missing', revision: '0' };
    };
    const host = {
      assertCurrent() { if (!bound) throw new OutboxRejected('Fixture identity changed'); },
      async save(wire: CodeRequest) { item.sent = { wire: structuredClone(wire) }; },
      async receipt() { return receipt(); },
      send(wire: CodeRequest) {
        assert.deepEqual(wire, item.sent?.wire, 'wire must be saved before send and identical on retry');
        writes++;
        if (writes === 1 && (fault === 'precommit' || rejected)) return;
        assert.ok(!ledger.has(wire.id), 'a durable command must not be dispatched again');
        ledger.set(wire.id, structuredClone(wire));
      },
      recover() { recovered++; },
    };
    const dispatch = async (revision: string) => {
      if (sender === 'mobile') return recoverOrSendCode(item, request, revision, host);
      host.assertCurrent();
      const saved = item.sent?.wire;
      if (!saved) { await host.save(request); host.send(request); return; }
      if (saved.expectedConversationRevision !== revision) throw new OutboxRejected('Fixture revision changed');
      const found = await host.receipt();
      host.assertCurrent();
      const decision = codeReceiptDecision(found, saved.id, revision, digest(saved));
      if (decision === 'accepted') { host.recover(); return; }
      if (decision !== 'resend') throw new OutboxRejected('Fixture receipt rejected');
      host.send(saved);
    };
    await dispatch('0');
    assert.ok(item.sent?.wire);
    const revision = fault === 'revision' ? '1' : '0';
    if (rejected) {
      await assert.rejects(dispatch(revision), OutboxRejected);
      assert.equal(writes, 1);
      assert.ok(!ledger.has(request.id));
      assert.ok(item.sent?.wire, 'review must retain the draft');
      reviewed++;
      continue;
    }
    if (fault === 'ack' || fault === 'precommit' || fault === 'reconnect' || fault === 'uncertain') {
      await dispatch(revision);
      assert.equal(receipts, 1);
      assert.equal(writes, fault === 'precommit' ? 2 : 1);
      assert.equal(recovered, fault === 'precommit' ? 0 : 1);
    }
    retries += writes - 1;
  }

  // The scheduler model uses FIFO within each lane and a seeded interleaving
  // across lanes. It is separate from the real daemon queue integration.
  const waiting = Array.from({ length: lanes }, (_, lane) => [...ledger.values()].filter(wire => wire.workerId === idFor(lane + 1)));
  const expectedRuns = new Map<string, WorkspaceRun & { frames: Frame[] }>();
  while (waiting.some(lane => lane.length)) {
    const active = waiting.filter(lane => lane.length);
    const request = active[pick(active.length)]!.shift()!;
    starts.push(request.id);
    const terminal = fault === 'uncertain' ? { type: 'error', code: 'interrupted_unknown', message: 'Fixture needs review' }
      : { type: 'done', text: 'Fixture reply' };
    const frames: Frame[] = [{ type: 'accepted' }, { type: 'delta', text: 'Fixture ' }, { type: 'delta', text: 'reply' }, terminal]
      .map((value, i) => ({ ...value, seq: i + 1, requestId: request.id, workerId: request.workerId! }));
    expectedRuns.set(request.id, { requestId: request.id, prompt: request.prompt, terminated: true, frames });
    if (fault === 'uncertain') uncertain++;
    else completed++;
  }

  for (const peer of ['desktop', 'mobile'] as const) {
    const bindings = new Map([...expectedRuns].map(([id, run]) => {
      const received: Frame[] = [];
      let pulledFrom: number | undefined;
      const replay = new TurnReplay<Frame>(0, {
        deliver: frame => received.push(frame),
        pull: cursor => { pulledFrom = cursor; return true; },
        historyRequired: () => assert.fail('fixture has a complete durable suffix'),
      });
      return [id, { run, received, replay, pulledFrom: () => pulledFrom }] as const;
    }));
    if (!bindings.size) continue;
    // Share one wire stream per peer. Selection by request ID is a model seam.
    // Wrong placements are checked against the workspace projections afterwards.
    const foreignId = idFor(999);
    const wire: Frame[] = [{ type: 'delta', seq: 1, requestId: foreignId, workerId: idFor(1), text: 'Fixture foreign' }];
    for (const { run: { frames } } of bindings.values()) {
      const live = fault === 'reconnect' ? frames.slice(0, 1)
        : fault === 'reorder' ? [frames[0]!, frames[3]!, frames[2]!]
        : fault === 'duplicate' ? [...frames, ...frames] : frames;
      wire.push(...live);
    }
    const stream = shuffle(wire, pick);
    if (lanes > 1) {
      assert.ok(new Set(stream.filter(frame => bindings.has(frame.requestId)).map(frame => frame.workerId)).size > 1);
      interleavedStreams++;
    }
    const receive = (frame: Frame) => {
      const binding = bindings.get(frame.requestId);
      if (binding) binding.replay.receive(frame.seq, frame);
      else modeledForeignFrames++;
    };
    const workspaces = new Map(Array.from({ length: lanes }, (_, lane) => [idFor(lane + 1), new Set<string>()]));
    const expected = new Map<string, string | null>([[foreignId, null]]);
    try {
      stream.forEach(receive);
      // Mix the requested durable suffixes too. A replay never gets an array
      // preselected by the caller's workspace when it consumes this stream.
      const suffixes: Frame[] = [];
      for (const { run, received, replay, pulledFrom } of bindings.values()) {
        if (received.length === run.frames.length) continue;
        if (fault === 'reconnect') replay.pause();
        replay.recover();
        assert.notEqual(pulledFrom(), undefined);
        suffixes.push(...run.frames.slice(pulledFrom()!));
      }
      shuffle(suffixes, pick).forEach(receive);
      for (const [id, { run, received }] of bindings) {
        assert.deepEqual(received, run.frames, 'replay must settle once in sequence');
        const view = { ...run, frames: received };
        const worker = received[0]!.workerId;
        expected.set(id, ledger.get(id)!.workerId!);
        if (peer === 'desktop') {
          const merged = fault === 'stale-history'
            ? mergeRun(view, { ...run, frames: run.frames.slice(0, 2), terminated: false })
            : mergeRun(undefined, view);
          if (fault === 'stale-history') desktopStaleMerges++;
          assert.deepEqual(merged, run);
          workspaces.get(worker)!.add(merged.requestId);
        } else {
          const messages = workerRunMessages(view);
          assert.ok(messages.some(message => message.role === 'user' && message.text === run.prompt));
          assert.ok(messages.some(message => message.role === 'lucid' && message.requestId === id &&
            (fault === 'uncertain' ? message.state === 'error' && message.errorCode === 'interrupted_unknown'
              : message.state === 'done' && message.text === 'Fixture reply')));
          for (const message of messages) if (message.requestId) workspaces.get(worker)!.add(message.requestId);
        }
        projectedPeers++;
      }
      modeledAbsenceChecks += assertWorkspaceIsolation([...workspaces].map(([workspace, requestIds]) => ({ workspace, requestIds })), expected);
    } finally {
      for (const { replay } of bindings.values()) replay.stop();
    }
  }
  assert.equal(new Set(starts).size, starts.length);
  assert.equal(starts.length, ledger.size);
  assert.equal(completed + uncertain + reviewed, turns.length, 'every draft must have a terminal outcome or visible review');
  for (let lane = 0; lane < lanes; lane++) {
    const ids = new Set([...ledger.values()].filter(wire => wire.workerId === idFor(lane + 1)).map(wire => wire.id));
    assert.deepEqual(starts.filter(id => ids.has(id)), [...ids], 'same-workspace FIFO');
  }
  return { fault, sender, lanes, submitted: turns.length, committed: ledger.size, providerStarts: starts.length,
    retries, reviewed, completed, uncertain, projectedPeers, interleavedStreams, modeledForeignFrames, modeledAbsenceChecks, desktopStaleMerges };
}

async function main() {
  const seed = Number(process.argv[2] ?? 934635);
  const count = Number(process.argv[3] ?? 10_000);
  const start = Number(process.argv[4] ?? 0);
  assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 100_000);
  assert.ok(Number.isSafeInteger(start) && start >= 0);
  const totals = { submitted: 0, committed: 0, providerStarts: 0, retries: 0, reviewed: 0, completed: 0,
    uncertain: 0, projectedPeers: 0, interleavedStreams: 0, modeledForeignFrames: 0, modeledAbsenceChecks: 0, desktopStaleMerges: 0 };
  const coverage: Record<string, number> = {};
  const failures: { index: number; error: string }[] = [];
  for (let index = start; index < start + count; index++) {
    try {
      const result = await scenario(seed, index);
      const group = `${result.sender}/${result.lanes}/${result.fault}`;
      coverage[group] = (coverage[group] ?? 0) + 1;
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += result[key];
    } catch (error) {
      failures.push({ index, error: error instanceof Error ? error.message.split('\n')[0]! : String(error) });
    }
  }
  console.log(JSON.stringify({ mode: 'seeded model with production receipt, replay and projection functions',
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    seed, start, scenarios: count, passed: count - failures.length, failed: failures.length, failures, coverage, ...totals }, null, 2));
  if (failures.length) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
