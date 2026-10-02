import test from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionOwnership, OwnedExecutor } from './ownership.js';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { resolve, promise };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('native sessions and shared workspaces serialize across requests and providers', async () => {
  const ownership = new ExecutionOwnership();
  const end = gate();
  const starts: string[] = [];
  const provider = (name: string) => new OwnedExecutor({ name, run: async (input) => {
    starts.push(input.userPrompt);
    if (input.userPrompt === 'first') await end.promise;
    return { text: 'done' };
  } }, name, ownership);
  const claude = provider('claude'), codex = provider('codex');
  const first = claude.run({ userPrompt: 'first', resume: 'session', cwd: '/workspace/a', permissionMode: 'auto' });
  await tick();
  const sameSession = claude.run({ userPrompt: 'same session', resume: 'session', cwd: '/workspace/b', permissionMode: 'auto' });
  const sameWorkspace = codex.run({ userPrompt: 'same workspace', cwd: '/workspace/a', permissionMode: 'auto' });
  await codex.run({ userPrompt: 'independent', cwd: '/workspace/c', permissionMode: 'auto' });
  assert.deepEqual(starts, ['first', 'independent']);
  end.resolve();
  await Promise.all([first, sameSession, sameWorkspace]);
  assert.equal(starts.length, 4);
});

test('cancelling a waiter never starts it or releases the current owner', async () => {
  const ownership = new ExecutionOwnership();
  const release = await ownership.acquire(['session']);
  const controller = new AbortController();
  const waiting = ownership.acquire(['session'], controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  let acquired = false;
  const next = ownership.acquire(['session']).then((release) => { acquired = true; release(); });
  await tick();
  assert.equal(acquired, false);
  release();
  await next;
});

test('stream ownership includes asynchronous provider cleanup', async () => {
  const ownership = new ExecutionOwnership();
  const cleanup = gate();
  const starts: string[] = [];
  const executor = new OwnedExecutor({
    name: 'fixture', run: async () => ({ text: '' }),
    runStream: async function* (input) {
      starts.push(input.userPrompt);
      try { yield { type: 'done', text: input.userPrompt } as const; }
      finally { if (input.userPrompt === 'first') await cleanup.promise; }
    },
  }, 'fixture', ownership);
  const consume = async (prompt: string) => { for await (const _ of executor.runStream({ userPrompt: prompt, resume: 'native' })) {} };
  const first = consume('first');
  await tick();
  const next = consume('next');
  await tick();
  assert.deepEqual(starts, ['first']);
  cleanup.resolve();
  await Promise.all([first, next]);
  assert.deepEqual(starts, ['first', 'next']);
});


test('an outer coding lease includes the baseline and final snapshot without deadlocking the adapter', async () => {
  const ownership = new ExecutionOwnership();
  const baseline = gate(), snapshot = gate();
  const starts: string[] = [];
  const executor = new OwnedExecutor({ name: 'fixture', run: async (input) => {
    starts.push(input.userPrompt); return { text: 'done' };
  } }, 'fixture', ownership);
  const input = { userPrompt: 'first', resume: 'thread', cwd: '/repo', permissionMode: 'auto' as const };
  const first = executor.withOwnership(input, async () => {
    await baseline.promise;
    await executor.run(input);
    await snapshot.promise;
  });
  await tick();
  const next = executor.run({ ...input, userPrompt: 'next' });
  await tick();
  assert.deepEqual(starts, []);
  baseline.resolve(); await tick();
  assert.deepEqual(starts, ['first']);
  snapshot.resolve(); await Promise.all([first, next]);
  assert.deepEqual(starts, ['first', 'next']);
});
