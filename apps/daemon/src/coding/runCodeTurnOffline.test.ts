import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { ProviderError, type AgentExecutor, type ExecutorRunInput, type ExecutorStreamEvent } from '@lucidity/runtime';
import { runCodeTurn } from './runCodeTurn.js';

test('a turn is offered for holding only when nothing ran, and never for commands or agent exchanges', async t => {
  const repo = mkdtempSync(join(tmpdir(), 'lucid-offline-turn-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const offline = new ProviderError('API Error: Connection refused', { kind: 'connection', provider: 'claude', unstarted: true });
  const dropped = new ProviderError('API Error: Connection reset', { kind: 'connection', provider: 'claude' });
  const signedOut = new ProviderError('Not logged in', { kind: 'sign_in', provider: 'claude' });
  const tool: ExecutorStreamEvent = { type: 'tool_call', name: 'Bash', phase: 'start' };

  const run = async (error: Error, events: ExecutorStreamEvent[] = [], request: Record<string, unknown> = {}) => {
    const held: unknown[] = [], frames: any[] = [], inputs: ExecutorRunInput[] = [];
    const executor = { name: 'fixture', strictResume: true, run: async () => { throw error; }, async *runStream(input: ExecutorRunInput) {
      inputs.push(input);
      yield* events;
      throw error;
    } } as unknown as AgentExecutor;
    await runCodeTurn({ id: uuidv7(), repoId: 'repo', prompt: 'Change the header', ...request }, {
      repos: [{ id: 'repo', path: repo }], executor, send: frame => frames.push(frame),
      prepareWorkspace: async () => ({ path: repo, branch: 'fixture', mode: 'worktree' }),
      hold: async failure => { held.push(failure); return true; },
    });
    return { held, errors: frames.filter(frame => frame.type === 'error'), input: inputs[0]! };
  };

  const unstarted = await run(offline, [{ type: 'retry', attempt: 10, maxRetries: 10, retryInMs: 1, kind: 'connection', provider: 'claude' }]);
  assert.deepEqual(unstarted.held, [{ provider: 'claude', certain: true }]);
  assert.deepEqual(unstarted.errors, []);
  assert.deepEqual(unstarted.input.releaseWhenOffline, { afterMs: 180_000 });

  const afterTool = await run(dropped, [tool]);
  assert.deepEqual(afterTool.held, []);
  assert.match(afterTool.errors[0].message, /partway through this turn, so it was not run again/);
  assert.equal(afterTool.errors[0].code, 'connection_lost');
  assert.equal(afterTool.errors[0].detail, 'API Error: Connection reset');

  // Even a provider that claims nothing started is not believed once output was seen.
  assert.deepEqual((await run(offline, [{ type: 'delta', text: 'Looking' }])).held, []);

  const auth = await run(signedOut);
  assert.deepEqual(auth.held, []);
  assert.equal(auth.errors[0].message, 'Not logged in');

  for (const request of [{ scheduledTaskId: uuidv7() }, { agentMessage: { targetId: 'x' } }, { prompt: '/compact', resume: 'session' }]) {
    const other = await run(offline, [], request);
    assert.deepEqual(other.held, []);
    assert.equal(other.input?.releaseWhenOffline, undefined);
  }
});
