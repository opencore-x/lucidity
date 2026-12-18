import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CodexExecutor, ExecutionOwnership, HealthAwareExecutor, OwnedExecutor, ProviderRouter } from '@lucidity/runtime';
import { AccountExecutor } from './executor.js';
import { AccountPolicyError, ProviderAccountStore } from './store.js';
import { RecoveryExecutor } from '../providerRecovery.js';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'executor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ProviderAccountStore(dir);
  const work = store.add('codex', 'Work');
  const restrict = () => store.route(store.view().revision, {
    defaults: { claude: 'current', codex: 'current' },
    rules: [{ scope: 'organization', target: 'github.com/team', provider: 'codex', accountId: work.id }],
  });
  return { store, work, restrict };
}

test('a changed origin during verification invalidates the pin and releases the profile', async t => {
  const { store, work, restrict } = fixture(t);
  restrict();
  let origin = 'github.com/personal/app';
  store.repository = () => origin;
  const alias = store.add('codex', 'Other');
  const executor = new AccountExecutor('codex', store, () => assert.fail('must not open an adapter'),
    async () => { origin = 'github.com/team/app'; }, () => false);
  await assert.rejects(executor.run({ userPrompt: 'private', accountId: alias.id }), AccountPolicyError);
  assert.equal(executor.isActive(alias.id), false);
  assert.equal(store.selection('codex', origin).account.id, work.id);
});

test('policy is checked after waiting for ownership, including inspection and preparation', async t => {
  for (const mode of ['run', 'stream', 'inspect', 'prepare']) {
    const { store, restrict } = fixture(t);
    const ownership = new ExecutionOwnership();
    const release = await ownership.acquire(['session:codex:old']);
    store.repository = () => 'github.com/team/app';
    const executor = new AccountExecutor('codex', store, () => new HealthAwareExecutor(new OwnedExecutor({
      name: 'fake', run: async () => assert.fail(), inspect: async () => assert.fail(),
      async *runStream() { assert.fail(); },
    }, 'codex', ownership)), async () => {}, () => false);
    const input = { userPrompt: 'private', resume: 'old' };
    const pending = mode === 'run' ? executor.run(input)
      : mode === 'stream' ? executor.runStream(input).next()
      : mode === 'inspect' ? executor.inspect({ sessionId: 'old', turnId: 'turn' })
      : executor.withOwnership(input, async () => assert.fail());
    await new Promise(resolve => setImmediate(resolve));
    restrict();
    release();
    await assert.rejects(pending, AccountPolicyError, mode);
    assert.equal(executor.isActive('current'), false);
  }
});

test('current and aliases verify the actual execution and inspection connections without login fallback', async t => {
  const { store, work } = fixture(t);
  const checked: string[] = [], calls: string[] = [];
  Object.assign(store, { assertCodexIdentity(id: string, workspace: string | undefined) {
    assert.equal(workspace, 'exclusive');
    checked.push(id);
    throw new AccountPolicyError('This login belongs to an exclusive workspace.');
  } });
  const native = new CodexExecutor({ connect: () => ({
    events: (async function* () {})(), close() {}, respond() {},
    async request<T>(method: string) {
      calls.push(method);
      return (method === 'account/read' ? { account: { type: 'chatgpt' }, workspaceRouting: { chatgptAccountId: 'exclusive' } }
        : { data: [{ model: 'one', displayName: 'One', isDefault: true, supportedReasoningEfforts: [] }] }) as T;
    },
  }) });
  const executor = new AccountExecutor('codex', store, () => new HealthAwareExecutor(new OwnedExecutor(
    new RecoveryExecutor(native, 'codex'), 'codex', new ExecutionOwnership())), async () => {}, () => false);
  const router = new ProviderRouter({ codex: executor, claude: { name: 'alternate', run: async () => assert.fail() } },
    () => ({ provider: 'codex' }));
  await assert.rejects(router.run({ userPrompt: 'private', noTools: true }), AccountPolicyError);
  await assert.rejects(executor.runStream({ userPrompt: 'private', accountId: work.id, resume: 'old' }).next(), AccountPolicyError);
  assert.equal((await executor.inspect({ sessionId: 'old', turnId: 'turn' })).status, 'unknown');
  assert.deepEqual(checked, ['current', work.id, 'current']);
  assert.equal(calls.some(method => method.startsWith('thread/')), false);
  assert.equal(executor.health().problem, undefined);
});
