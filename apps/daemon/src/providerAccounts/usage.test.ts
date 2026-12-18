import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexExecutor, ExecutionOwnership, HealthAwareExecutor, OwnedExecutor, encodeSession } from '@lucidity/runtime';
import { ProviderAccountStore } from './store.js';
import { RecoveryExecutor } from '../providerRecovery.js';
import { AccountExecutor } from './executor.js';
import { accountUsage } from './usage.js';

const email = 'work@example.test';
const workspaceId = 'private-workspace';
const identityKey = JSON.stringify([email, workspaceId]);
const query = { repoId: 'untrusted-alias', provider: 'claude' } as const;
function fixture(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'account-usage-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', path, ...args], { stdio: 'ignore' });
  git('init');
  git('remote', 'add', 'origin', 'git@github.com:example/app.git');
  const store = new ProviderAccountStore(path);
  const work = store.add('codex', 'Work');
  store.verified('codex', work.id, identityKey, 'private email');
  const reads: string[] = [];
  const deps: Parameters<typeof accountUsage>[0] = {
    store, signingIn: () => false, tokenOnly: () => false,
    workspaces: {
      editorWorkspace: () => ({ path, branch: '', revision: '0', status: 'idle', baseRef: undefined, baseSha: undefined }),
      resume: () => encodeSession({ provider: 'codex', id: 'private-session', accountId: work.id }),
    },
    driver: { check: async () => ({ key: identityKey, label: 'private email', workspaceId: 'private-workspace' }) },
    read: async (provider, id, verify) => {
      verify?.(workspaceId, email);
      verify?.(workspaceId, email);
      reads.push(provider + ':' + id);
      return { provider, sampledAt: new Date().toISOString(), status: 'available', windows: [] };
    },
  };
  const protect = () => {
    const view = store.view.bind(store);
    const lock = { scope: 'organization', provider: 'codex', target: 'github.com/example', accountId: work.id, exclusive: true } as const;
    store.view = () => ({ ...view(), routing: { ...view().routing, rules: [lock] } });
    store.route(view().revision, { ...view().routing, rules: [{ scope: 'organization', provider: 'codex', target: lock.target, accountId: work.id }] });
    Object.assign(store, { assertCodexIdentity: (id: string, workspace: string) => {
      if (id !== work.id || workspace !== 'private-workspace') throw Error('identity mismatch');
    } });
  };
  return { work, deps, protect, reads, git };
}

test('the saved conversation owns usage, inspecting another provider never changes it', async t => {
  const { work, deps, reads } = fixture(t);
  const before = deps.store.view();
  const first = await accountUsage(deps, query);
  assert.equal(first.active.id, work.id);
  assert.equal(first.reading.state, 'available');
  assert.doesNotMatch(JSON.stringify(first), /private|secret|directory|identity/);
  const other = await accountUsage(deps, { ...query, inspect: { provider: 'claude', id: 'current' } });
  assert.deepEqual(first.active, other.active);
  assert.deepEqual(reads, ['codex:' + work.id, 'claude:current']);
  assert.deepEqual(deps.store.view(), before);
});

test('protected origin limits the list and rejects inspection in either direction', async t => {
  const { deps, work, protect, reads, git } = fixture(t);
  protect();
  deps.workspaces.resume = () => undefined;
  const result = await accountUsage(deps, query);
  assert.equal(result.required, true);
  assert.equal(result.reading.state, 'available');
  assert.deepEqual(result.others, []);
  await assert.rejects(accountUsage(deps, { ...query, inspect: { provider: 'codex', id: 'current' } }));
  git('remote', 'set-url', 'origin', 'git@github.com:example-other/app.git');
  await assert.rejects(accountUsage(deps, { ...query, inspect: { provider: 'codex', id: work.id } }));
  const alias = await accountUsage(deps, { ...query, provider: 'codex' });
  assert.equal(alias.reading.state, 'unverified');
  assert.deepEqual(reads, ['codex:' + work.id]);
});

test('an exclusive assignment never claims a conflicting saved conversation', async t => {
  const { deps, protect, work } = fixture(t);
  protect();
  for (const [provider, accountId, conflict] of [
    ['claude', 'current', true], ['codex', 'current', true], ['codex', undefined, true], ['codex', work.id, false],
  ] as const) {
    const resume = encodeSession({ provider, accountId, id: 'saved' });
    deps.workspaces.resume = () => resume;
    const result = await accountUsage(deps, query);
    assert.equal(result.required, true);
    assert.equal(result.active.id, work.id);
    assert.equal(!!result.ownershipConflict, conflict);
    assert.deepEqual(result.others, []);
    assert.equal(result.reading.state, 'available');
  }
});

test('no telemetry on sign-out, failed verification, changed identity or provider failure', async t => {
  const { deps, reads } = fixture(t);
  deps.driver.check = async () => null;
  assert.equal((await accountUsage(deps, query)).reading.state, 'signed-out');
  deps.driver.check = async () => { throw Error('private token'); };
  assert.equal((await accountUsage(deps, query)).reading.state, 'unverified');
  assert.equal(reads.length, 0);
  let key = identityKey;
  deps.driver.check = async () => ({ key, label: 'private', workspaceId });
  const read = deps.read;
  deps.read = async () => { throw Error('secret'); };
  assert.equal((await accountUsage(deps, query)).reading.state, 'unavailable');
  deps.read = (...args) => { key = 'changed'; return read(...args); };
  assert.equal((await accountUsage(deps, query)).reading.state, 'unverified');
});

test('changing origin while a protected read is in flight discards the result', async t => {
  const { deps, protect, git } = fixture(t);
  protect();
  const read = deps.read;
  deps.read = (...args) => { git('remote', 'remove', 'origin'); return read(...args); };
  await assert.rejects(accountUsage(deps, query));
});

test('the connection reading Codex limits must prove the same account before and after', async t => {
  const { deps, protect, work } = fixture(t);
  protect();
  for (const [before, after, rpcEmail, expected] of [
    [workspaceId, workspaceId, email, 11],
    ['personal-id', 'personal-id', email, null],
    [undefined, workspaceId, email, null],
    [workspaceId, 'personal-id', email, null],
    [workspaceId, undefined, email, null],
    [workspaceId, workspaceId, 'personal@example.test', null],
    [workspaceId, workspaceId, undefined, null],
  ] as const) {
    const ids = [before, after];
    let reads = 0, closed = false;
    const executor = new AccountExecutor('codex', deps.store, id => {
      assert.equal(id, work.id);
      const codex = new CodexExecutor({ connect: () => ({
        events: (async function* () {})(), respond() {}, close() { closed = true; },
        async request<T>(method: string, params: unknown): Promise<T> {
          if (method === 'initialize') {
            assert.deepEqual((params as { capabilities: unknown }).capabilities, { experimentalApi: true });
            return {} as T;
          }
          if (method === 'account/read') return { account: { type: 'chatgpt', email: rpcEmail },
            workspaceRouting: { chatgptAccountId: ids.shift() } } as T;
          assert.equal(method, 'account/rateLimits/read');
          reads++;
          return { rateLimits: { primary: { usedPercent: expected ?? 97, windowDurationMins: 300 } } } as T;
        },
      }) });
      return new HealthAwareExecutor(new OwnedExecutor(new RecoveryExecutor(codex, 'codex'), 'codex', new ExecutionOwnership()));
    }, async () => {}, () => false);
    deps.read = (_, accountId, verifyCodex) => executor.usage({ accountId, verifyCodex });
    const { reading } = await accountUsage(deps, query);
    assert.equal(reading.state, expected ? 'available' : 'unverified');
    if (reading.state === 'available') assert.equal(reading.data.windows[0]?.usedPercent, expected);
    else assert.ok(!('data' in reading));
    assert.equal(reads, before === workspaceId && rpcEmail === email ? 1 : 0);
    assert.ok(closed);
    await executor.dispose();
  }
});

test('dropping the transport check cannot produce a Codex reading', async t => {
  const { deps } = fixture(t);
  const read = deps.read;
  deps.read = (provider, id) => read(provider, id);
  assert.equal((await accountUsage(deps, query)).reading.state, 'unverified');
});
