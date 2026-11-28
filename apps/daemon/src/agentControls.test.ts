import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentControls, type SteeringEvent } from './agentControls.js';
import { CodexRpcError, TurnNotRunningError, HealthAwareExecutor, OwnedExecutor, ExecutionOwnership, type AgentExecutor, type SteeringState } from '@lucidity/runtime';
import { RecoveryExecutor } from './providerRecovery.js';

test('steering diagnostics traverse production wrappers and omit private payloads and provider text', async () => {
  let state: SteeringState = 'starting';
  const events: SteeringEvent[] = [];
  const native: AgentExecutor = { name: 'codex', run: async () => assert.fail('No inference'),
    steeringState: () => state,
    steer: async () => { state = 'active'; throw new CodexRpcError('SECRET provider text', 'turn/steer', 'rejected', -32600); },
  };
  const wrapped = new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor(native, 'codex'), 'codex', new ExecutionOwnership()));
  const idle: AgentExecutor = { name: 'claude', run: native.run, steeringState: () => 'not_running',
    steer: async () => { throw new TurnNotRunningError(); } };
  const controls = new AgentControls([idle, wrapped], event => events.push(event));
  await assert.rejects(controls.steer('turn-id', 'SECRET prompt', [{ mediaType: 'image/png', dataBase64: 'SECRET image' }], 'control-id'));
  const event = events.find(event => event.provider === 'codex')!;
  assert.equal(event.requestId, 'turn-id');
  assert.equal(event.controlId, 'control-id');
  assert.equal(event.stateBefore, 'starting');
  assert.equal(event.stateAfter, 'active');
  assert.equal(event.outcome, 'failed');
  assert.equal(event.failure, 'rejected');
  assert.equal(event.rpcMethod, 'turn/steer');
  assert.equal(event.rpcCode, -32600);
  assert.ok(event.durationMs >= 0 && Number.isFinite(Date.parse(event.at)));
  assert.equal(events.find(event => event.provider === 'claude')?.outcome, 'not_running');
  assert.ok(!JSON.stringify(events).includes('SECRET'));
});

test('steering logs acceptance, distinguishes aborts and tolerates broken diagnostic sinks', async () => {
  const events: SteeringEvent[] = [];
  let failure: Error | undefined;
  const provider: AgentExecutor = { name: 'fixture', run: async () => assert.fail('No inference'),
    steeringState: () => { throw new Error('Diagnostics unavailable'); },
    steer: async () => { if (failure) throw failure; },
  };
  const controls = new AgentControls([provider], event => { events.push(event); throw new Error('Log sink unavailable'); });
  await controls.steer('turn', 'private');
  assert.equal(events[0]!.outcome, 'accepted');
  assert.equal(events[0]!.stateBefore, 'unknown');
  failure = Object.assign(new Error('private'), { name: 'AbortError' });
  await assert.rejects(controls.steer('turn', 'private'), error => error === failure);
  assert.equal(events[1]!.failure, 'aborted');
  failure = new Error('private');
  await assert.rejects(controls.steer('turn', 'private'), error => error === failure);
  assert.equal(events[2]!.failure, 'unknown');
});

test('steering preserves the owning provider failure instead of hiding it behind the idle provider', async () => {
  const failure = new Error('Codex connection closed while sending the correction.');
  const provider = (steer: AgentExecutor['steer']): AgentExecutor => ({ name: 'fixture', run: async () => assert.fail('Must not create a turn'), steer });
  const idle = provider(async () => { throw new TurnNotRunningError(); });
  const active = provider(async () => { throw failure; });
  for (const providers of [[idle, active], [active, idle]]) {
    const controls = new AgentControls(providers);
    await assert.rejects(controls.steer('turn', 'Correct it'), error => error === failure);
  }
  await assert.rejects(new AgentControls([idle]).steer('ended', 'Correct it'), /cannot accept a correction/);
  await new AgentControls([idle, provider(async () => {})]).steer('active', 'Correct it');
});

test('permission replies are bound to the owning request and expire on abort', async () => {
  const controls = new AgentControls([]);
  const signal = new AbortController();
  const frames: any[] = [];
  const pending = controls.request(
    'request',
    { id: 'native', toolName: 'Shell', toolInput: {} },
    signal.signal,
    (frame) => frames.push(frame),
  );
  const id = frames[0].id;
  assert.throws(() => controls.approve('other', id, true), /expired/);
  signal.abort();
  assert.equal(await pending, false);
  assert.throws(() => controls.approve('request', id, true), /expired/);
  assert.equal(frames.at(-1).type, 'approval_resolved');
});

test('replayed control IDs execute once and cannot change their payload', async () => {
  const controls = new AgentControls([]);
  let applied = 0;
  const action = async () => {
    applied++;
  };
  const results = await Promise.all([
    controls.once('id', 'same', action),
    controls.once('id', 'same', action),
  ]);
  assert.equal(applied, 1);
  assert.ok(results.every((result) => result.accepted));
  assert.equal(
    (await controls.once('id', 'different', action)).accepted,
    false,
  );
});

test('coding approvals remain open for days until an explicit decision', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controls = new AgentControls([]);
  const frames: any[] = [];
  const pending = controls.request('long', { id: 'tool', toolName: 'Shell', toolInput: {} },
    undefined, frame => frames.push(frame), null);
  t.mock.timers.tick(3 * 24 * 60 * 60_000);
  assert.equal(frames.length, 1);
  controls.approve('long', frames[0].id, true);
  assert.equal(await pending, true);
});
