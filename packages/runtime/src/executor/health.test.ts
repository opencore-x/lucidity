import test from 'node:test';
import assert from 'node:assert/strict';
import { HealthAwareExecutor, providerFailure } from './health.js';

test('catalog success checks sign-in but never claims inference allowance', async () => {
  let inference = 0;
  const executor = new HealthAwareExecutor({
    name: 'fixture',
    models: async () => [],
    run: async () => {
      inference++;
      return { text: 'ok' };
    },
  });
  const changes: string[] = [];
  executor.subscribe(() => changes.push(executor.health().auth));
  await executor.models();
  assert.equal(inference, 0);
  assert.deepEqual(changes, ['checking', 'authenticated']);
  assert.equal(executor.health().allowance, 'unknown');
  await executor.run({ userPrompt: 'fixture' });
  assert.equal(executor.health().allowance, 'available');
});
test('login and quota failures have safe structured health and explicit recheck', async () => {
  let failure = 'OAuth token expired SECRET';
  const executor = new HealthAwareExecutor({
    name: 'fixture',
    models: async () => [],
    run: async () => {
      throw new Error(failure);
    },
  });
  await assert.rejects(executor.run({ userPrompt: 'fixture' }));
  assert.equal(executor.health().problem, 'login');
  assert.ok(!JSON.stringify(executor.health()).includes('SECRET'));
  failure = 'Usage limit reached';
  await assert.rejects(executor.run({ userPrompt: 'fixture' }));
  assert.equal(executor.health().allowance, 'exhausted');
  await executor.models();
  assert.equal(executor.health().auth, 'authenticated');
  assert.equal(executor.health().allowance, 'unknown');
  assert.equal(
    providerFailure(new Error('process exited')),
    undefined,
  );
});

test('thread, command, model and workspace failures preserve account readiness', async () => {
  for (const message of ['thread already has an active writer', 'Unknown command', 'Model not found', 'EACCES reading workspace', 'Session not found']) {
    const executor = new HealthAwareExecutor({
      name: 'fixture', models: async () => [],
      run: async () => { throw new Error(message); },
      runStream: async function* () { throw new Error(message); },
    });
    await executor.models();
    const before = executor.health();
    await assert.rejects(executor.run({ userPrompt: 'test' }));
    await assert.rejects(async () => { for await (const _ of executor.runStream({ userPrompt: 'test' })) {} });
    assert.deepEqual(executor.health(), before, message);
  }
});

test('refreshing a catalog preserves verified readiness while waiting and on transport failure', async () => {
  let refresh = false;
  let reject!: (error: Error) => void;
  const executor = new HealthAwareExecutor({
    name: 'fixture', run: async () => ({ text: 'ok' }),
    models: async () => refresh ? new Promise((_, fail) => { reject = fail; }) : [],
  });
  await executor.models();
  await executor.run({ userPrompt: 'test' });
  const before = executor.health();
  refresh = true;
  const pending = executor.models();
  assert.deepEqual(executor.health(), before);
  reject(new Error('connection lost'));
  await assert.rejects(pending);
  assert.deepEqual(executor.health(), before);
});
test('user cancellation does not turn provider sign-in into a failure', async () => {
  const controller = new AbortController();
  const executor = new HealthAwareExecutor({
    name: 'fixture',
    models: async () => [],
    run: async () => {
      controller.abort();
      throw new Error('stopped');
    },
  });
  await executor.models();
  await assert.rejects(
    executor.run({ userPrompt: 'fixture', signal: controller.signal }),
  );
  assert.equal(executor.health().auth, 'authenticated');
});
