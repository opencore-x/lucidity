import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProviderHealth } from '@lucidity/shared';
import { ProviderFallback, type ProviderMove } from './fallback.js';
import type { ExecutorRunInput } from './types.js';

function rig(options: {
  enabled?: boolean;
  fails?: Partial<Record<'claude' | 'codex', string>>;
  spare?: ProviderHealth;
} = {}) {
  const calls: ExecutorRunInput[] = [];
  const moves: (ProviderMove | null)[] = [];
  const fallback = new ProviderFallback({
    enabled: () => options.enabled ?? true,
    provider: () => 'codex',
    health: () => options.spare ?? { auth: 'authenticated', allowance: 'unknown' },
    onRun: (_job, move) => moves.push(move),
    executor: {
      async run(input) {
        calls.push(input);
        const message = options.fails?.[input.provider ?? 'codex'];
        if (message) throw new Error(message);
        return { text: input.provider ?? 'codex' };
      },
    },
  });
  return { fallback, calls, moves };
}

const signedOut = 'Claude needs subscription authentication.';
const exhausted = 'You have reached your usage limit.';

test('a job that runs normally stays on its provider and clears any earlier move', async () => {
  const { fallback, calls, moves } = rig();
  assert.equal((await fallback.run('journal', { userPrompt: 'x' })).text, 'codex');
  assert.equal(calls.length, 1);
  assert.deepEqual(moves, [null]);
});

test('a signed-out or exhausted provider moves the job, without its model', async () => {
  for (const [message, reason] of [[signedOut, 'login'], [exhausted, 'allowance']] as const) {
    const { fallback, calls, moves } = rig({ fails: { codex: message } });
    const result = await fallback.run('journal', { userPrompt: 'x', model: 'gpt-6-astra', effort: 'low' });
    assert.equal(result.text, 'claude');
    assert.equal(calls[1]!.provider, 'claude');
    assert.equal(calls[1]!.model, undefined);
    assert.equal(calls[1]!.effort, undefined);
    assert.deepEqual(moves, [{ from: 'codex', to: 'claude', reason }]);
  }
});

test('nothing moves unless the owner opted in', async () => {
  const { fallback, calls } = rig({ enabled: false, fails: { codex: signedOut } });
  await assert.rejects(fallback.run('journal', { userPrompt: 'x' }), /subscription authentication/);
  assert.equal(calls.length, 1);
});

test('other failures, resumed sessions and cancelled runs stay where they are', async () => {
  const other = rig({ fails: { codex: 'Workspace not found' } });
  await assert.rejects(other.fallback.run('journal', { userPrompt: 'x' }), /Workspace/);
  assert.equal(other.calls.length, 1);

  const resumed = rig({ fails: { codex: signedOut } });
  await assert.rejects(resumed.fallback.run('journal', { userPrompt: 'x', resume: 'session' }));
  assert.equal(resumed.calls.length, 1);

  const controller = new AbortController();
  controller.abort();
  const cancelled = rig({ fails: { codex: signedOut } });
  await assert.rejects(cancelled.fallback.run('journal', { userPrompt: 'x', signal: controller.signal }));
  assert.equal(cancelled.calls.length, 1);
});

test('a job does not move to a provider that is known to be unavailable', async () => {
  const { fallback, calls, moves } = rig({
    fails: { codex: exhausted },
    spare: { auth: 'login_required', allowance: 'unknown' },
  });
  await assert.rejects(fallback.run('journal', { userPrompt: 'x' }), /usage limit/);
  assert.equal(calls.length, 1);
  assert.deepEqual(moves, []);
});

test('a scheduled retry rechecks both routes at dispatch', async () => {
  let allowed = true;
  const fallback = new ProviderFallback({
    provider: () => 'codex', enabled: () => true,
    health: () => ({ auth: 'authenticated', allowance: 'available' }),
    executor: {
      allowsAutomaticFallback: () => allowed,
      async run(input) {
        if (!input.provider) throw new Error(exhausted);
        allowed = false;
        input.assertRoute?.();
        assert.fail('blocked prompt sent');
      },
    },
  });
  await assert.rejects(fallback.run('job', { userPrompt: 'private' }), /routing changed/);
});
