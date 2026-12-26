import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { CodexAccountLookupError, CodexRpcError, encodeSession, readCodexAccount } from '@lucidity/runtime';
import type { ProviderAccountsRouting } from '@lucidity/shared';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { conversationKey, RuntimeStore } from '../runtimeStore.js';
import { ProviderAccountStore, type VerifiedIdentity } from './store.js';
import { ProviderAccountService } from './service.js';
import { AccountExecutor } from './executor.js';
import { workspaceAccountRoutes } from './workspaceRoutes.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'exclusive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new ProviderAccountStore(root);
  const work = store.add('codex', 'Work');
  const lock = { scope: 'organization', target: 'github.com/flowbi', provider: 'codex', accountId: work.id, exclusive: true } as const;
  const routing = { ...store.view().routing, rules: [lock] };
  const identity = { key: 'work-key', label: 'Work', workspaceId: 'private-workspace-id' };
  const verified = new Map([[work.id, identity]]);
  const apply = (next: ProviderAccountsRouting = routing) => store.route(store.view().revision, next, verified);
  return { root, store, work, lock, routing, identity, apply };
}

test('exclusive Codex organization rules work both ways, survive sign-out and require explicit removal', t => {
  const { root, store, work, routing, apply } = fixture(t);
  assert.throws(() => store.route(store.view().revision, routing), /updated Lucidity/);
  apply();
  store.unavailable('codex', work.id);
  const reopened = new ProviderAccountStore(root);
  const repo = 'github.com/FlowBI/future';
  assert.equal(reopened.selection('codex', repo).account.id, work.id);
  assert.equal(reopened.selection('codex', repo).restricted, true);
  assert.throws(() => reopened.selection('claude', repo), /exclusive/);
  assert.throws(() => reopened.selection('codex', repo, 'current'), /new conversation/);
  assert.throws(() => reopened.selection('codex', repo, ''), /new conversation/);
  for (const other of [undefined, 'github.com/flowbix/test', 'gitlab.com/flowbi/test']) {
    assert.throws(() => reopened.selection('codex', other, work.id), /only run/);
    assert.equal(reopened.selection('codex', other).account.id, 'current');
  }
  assert.throws(() => reopened.remove('codex', work.id), /assignments/);
  const { revision, routing: saved } = reopened.view();
  const ordinary = { ...saved, rules: saved.rules.map(({ exclusive, ...rule }) => rule) };
  assert.throws(() => reopened.route(revision, ordinary), /updated Lucidity/);
  assert.throws(() => reopened.route(revision, { ...ordinary, rules: [] }), /updated Lucidity/);
  assert.equal(JSON.parse(readFileSync(join(root, 'accounts.json'), 'utf8')).routing, undefined);
  reopened.route(revision, ordinary, new Map());
  assert.deepEqual(new ProviderAccountStore(root).view().routing, ordinary);
  assert.equal(reopened.selection('codex', undefined, work.id).account.id, work.id);
});

test('Code resolves each registered checkout and its saved pin without exposing the remote or session', async t => {
  const { root, store, work, apply } = fixture(t);
  const repo = join(root, 'main'), linked = join(root, 'linked');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', repo);
  git('-C', repo, '-c', 'user.email=test@example.test', '-c', 'user.name=Test', 'commit', '--no-gpg-sign', '--allow-empty', '-m', 'test');
  git('-C', repo, 'config', 'extensions.worktreeConfig', 'true');
  git('-C', repo, 'worktree', 'add', '--detach', linked);
  git('-C', repo, 'config', '--worktree', 'remote.origin.url', 'https://git.example.test/personal/app');
  git('-C', linked, 'config', '--worktree', 'remote.origin.url', 'git@github.com:FlowBI/app.git');
  const runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
  const repoId = 'local-alias', workerId = uuidv7();
  const allowlist = [{ id: repoId, path: repo }];
  const registry = new WorkspaceRegistry(runtime, () => allowlist);
  const service = new ProviderAccountService(store, {
    async check() { return assert.fail('passive list must not contact a provider'); }, async login() { assert.fail(); },
  });
  t.after(() => { service.dispose(); runtime.close(); });
  const main = { repoId }, worker = { repoId, workerId }, missing = { repoId, workerId: uuidv7() };
  const checkout = conversationKey({ kind: 'code', repoId, mode: 'in-place' });
  const workerRecord = { ...worker, path: linked, state: 'ready', conversationId: conversationKey({ ...worker, kind: 'code' }) };
  runtime.set('workers', workerId, workerRecord);
  const read = async () => (await service.command({ action: 'list', workspaces: [main, worker, missing] },
    scopes => workspaceAccountRoutes(scopes, store, registry, allowlist))).workspaceRoutes;
  assert.equal(await read(), undefined);
  apply();
  const required = { ...worker, revision: '0', state: 'exclusive', accountId: work.id };
  assert.deepEqual(await read(), [{ ...main, revision: '0', state: 'ordinary' }, required, { ...missing, state: 'unknown' }]);
  const resume = encodeSession({ provider: 'codex', accountId: work.id, id: 'private' });
  runtime.set('checkout-conversations', checkout, { revision: '2', resume });
  runtime.set('workers', workerId, { ...workerRecord, resume: 'legacy-claude' });
  assert.deepEqual(await read(), [
    { ...main, revision: '2', state: 'conflict', accountId: undefined },
    { ...required, state: 'conflict' }, { ...missing, state: 'unknown' },
  ]);
  runtime.set('workers', workerId, { ...workerRecord, resume: encodeSession({ provider: 'codex', id: 'old' }) });
  assert.equal((await read())?.[1]?.state, 'conflict');
  runtime.set('workers', workerId, { ...workerRecord, resume });
  assert.deepEqual((await read())?.[1], required);
  git('-C', linked, 'config', '--worktree', '--unset', 'remote.origin.url');
  assert.deepEqual((await read())?.[1], { ...worker, state: 'unknown' });
});

test('an account edit while checking a sidebar cannot mix two routing revisions', async t => {
  const { store, work, apply } = fixture(t);
  apply();
  const service = new ProviderAccountService(store, { async check() { return null; }, async login() {} });
  t.after(() => service.dispose());
  await assert.rejects(service.command({ action: 'list', workspaces: [{ repoId: 'app' }] }, async () => {
    store.rename('codex', work.id, 'Different');
    return [{ repoId: 'app', revision: '0', state: 'ordinary' }];
  }), /Accounts changed/);
});

test('conflicts and aliases fail atomically, including defaults and rules from another provider', t => {
  const { store, work, routing, identity, apply } = fixture(t);
  const before = store.view();
  const repo = { provider: 'codex', accountId: 'current', scope: 'repository', target: 'github.com/flowbi/application' } as const;
  for (const conflict of [repo, { ...repo, provider: 'claude' as const },
    { ...repo, target: 'gitlab.com/another/repo', accountId: work.id }]) {
    assert.throws(() => apply({ ...routing, rules: [...routing.rules, conflict] }), /conflicting/);
  }
  assert.throws(() => apply({ ...routing, defaults: { ...routing.defaults, codex: work.id } }), /default/);
  assert.throws(() => store.route(before.revision, routing, new Map()), /Verify/);
  assert.deepEqual(store.view(), before);
  const alias = store.add('codex', 'Alias');
  store.verified('codex', alias.id, 'other-key', 'Other', undefined, identity.workspaceId);
  assert.throws(() => apply(), /duplicate/);
  store.remove('codex', alias.id);
  apply();
  assert.doesNotMatch(JSON.stringify(store.view()), /private-workspace-id|work-key/);
  assert.throws(() => store.assertCodexIdentity(work.id, 'wrong'), /different workspace/);
  assert.throws(() => store.verified('codex', work.id, 'different', 'Work', undefined, 'wrong'), /different workspace/);
  assert.throws(() => store.assertCodexIdentity('current', undefined), /usable workspace/);
  assert.throws(() => store.verified('codex', work.id, 'different', 'Work'), /usable workspace/);
  assert.throws(() => store.assertCodexIdentity('current', identity.workspaceId), /exclusive/);
  assert.throws(() => store.verified('codex', 'current', 'other', 'Other', undefined, identity.workspaceId), /exclusive/);
  store.assertCodexIdentity(work.id, identity.workspaceId);
  store.assertCodexIdentity('current', 'other');
});

test('linked worktrees follow the actual origin and reject ambiguous or missing remotes', t => {
  const { root, store, work, apply } = fixture(t);
  apply();
  const repo = join(root, 'repo'), linked = join(root, 'linked');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', repo);
  git('-C', repo, '-c', 'user.email=test@example.test', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'test');
  git('-C', repo, 'worktree', 'add', '--detach', linked);
  git('-C', repo, 'remote', 'add', 'origin', 'git@github.com:FlowBI/new.git');
  assert.equal(store.selection('codex', store.repository(linked)).account.id, work.id);
  git('-C', repo, 'remote', 'set-url', 'origin', 'https://github.com./FlowBI/new.git');
  assert.throws(() => store.selection('claude', store.repository(linked)), /exclusive/);
  git('-C', repo, 'remote', 'set-url', 'origin', 'github.com/FlowBI/new.git');
  assert.throws(() => store.repository(linked), /origin/);
  git('-C', repo, 'remote', 'set-url', 'origin', 'https://github.com/other/app');
  assert.throws(() => store.selection('codex', store.repository(linked), work.id), /only run/);
  git('-C', repo, 'remote', 'set-url', '--add', 'origin', 'https://github.com/flowbi/app');
  assert.throws(() => store.repository(linked), /origin/);
  git('-C', repo, 'remote', 'remove', 'origin');
  assert.throws(() => store.repository(linked), /origin/);
});

test('exclusive command verifies a workspace even for an existing signed-in profile, once per new lock', async t => {
  const { store, work, routing, identity } = fixture(t);
  store.verified('codex', work.id, 'name-only', 'Work');
  let checks = 0;
  let workspaceId: string | undefined;
  const service = new ProviderAccountService(store, {
    async check(provider, directory) {
      assert.equal(provider, 'codex');
      assert.equal(directory, store.directory(provider, work.id));
      checks++;
      return { ...identity, displayKey: 'name-only', workspaceId };
    },
    async login() {},
  });
  t.after(() => service.dispose());
  const initial = service.view();
  assert.equal(initial.exclusiveSupported, true);
  const command = { action: 'routeExclusive', revision: initial.revision, routing } as const;
  await assert.rejects(service.command(command), /Cannot verify/);
  assert.deepEqual(store.view().routing, initial.routing);
  workspaceId = identity.workspaceId;
  const saved = await service.command(command);
  assert.equal(saved.revision, initial.revision + 1);
  assert.deepEqual(saved.routing, routing);
  assert.doesNotMatch(JSON.stringify(saved), /private-workspace-id|work-key/);
  await assert.rejects(service.command(command), /another device/);
  assert.equal(checks, 2);
  workspaceId = 'same-name-another-workspace';
  await assert.rejects(service.verify('codex', work.id), /different workspace/);
  assert.equal(store.get('codex', work.id).status, 'sign-in-needed');
  assert.deepEqual(service.view().routing, routing);
  const removed = await service.command({ ...command, revision: service.view().revision, routing: initial.routing });
  assert.deepEqual(removed.routing, initial.routing);
  assert.equal(checks, 3, 'a lost login cannot trap the owner in an exclusive assignment');
});

test('a competing edit while the provider is checking aborts the entire proposed change', async t => {
  const { store, work, routing, identity } = fixture(t);
  const service = new ProviderAccountService(store, {
    async check() {
      store.rename('codex', work.id, 'Renamed elsewhere');
      return identity;
    },
    async login() {},
  });
  t.after(() => service.dispose());
  const before = store.view();
  await assert.rejects(service.command({ action: 'routeExclusive', revision: before.revision, routing }), /another device/);
  assert.deepEqual(store.view().routing, before.routing);
  assert.equal(store.get('codex', work.id).label, 'Renamed elsewhere');
  assert.equal(store.get('codex', work.id).identityKey, undefined);
});

test('a temporary outage on cancellable execution recovers a locked identity without replaying work', async t => {
  const { store, work, identity, apply } = fixture(t);
  apply();
  let calls = 0;
  const service = new ProviderAccountService(store, {
    async check(_, _directory, _current, _token, signal, retryRead) {
      assert.ok(signal);
      assert.equal(retryRead, calls === 0);
      if (++calls === 1) {
        await readCodexAccount({
          events: (async function* () {})(), respond() {}, close() {},
          async request(method) { throw new CodexRpcError('Offline fixture', method, 'disconnected'); },
        }, { signal, retry: () => assert.fail('A disconnect must not retry on the same connection') });
      }
      return identity;
    },
    async login() {},
  });
  const controller = new AbortController();
  t.mock.method(store, 'repository', () => 'github.com/flowbi/app');
  const executor = new AccountExecutor('codex', store, () => assert.fail('Recovery must not start an executor'),
    (id, signal) => {
      assert.equal(signal, controller.signal);
      return service.verify('codex', id, signal);
    }, () => false);
  t.after(async () => { service.dispose(); await executor.dispose(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await assert.rejects(executor.run({ userPrompt: 'Do not replay', signal: controller.signal }), /Could not read the Codex account/);
  assert.equal(store.get('codex', work.id).status, 'unknown');
  t.mock.timers.tick(10_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.get('codex', work.id).status, 'signed-in');
  t.mock.timers.tick(60_000);
  assert.equal(calls, 2);
});

test('account recovery stops after cancellation, disposal, or a failed refresh', async t => {
  for (const disposition of ['cancel the check', 'cancel the timer', 'dispose during the refresh', 'persistent outage'] as const) {
    await t.test(disposition, async sub => {
      const { store, work, identity, apply } = fixture(sub);
      apply();
      sub.mock.timers.enable({ apis: ['setTimeout'] });
      const controller = new AbortController();
      let calls = 0, refreshSignal: AbortSignal | undefined;
      let complete!: () => void;
      const held = new Promise<void>(resolve => { complete = resolve; });
      const service = new ProviderAccountService(store, {
        async check(_, _directory, _current, _token, signal) {
          if (++calls === 1) {
            if (disposition === 'cancel the check') controller.abort();
            throw new CodexAccountLookupError(true);
          }
          if (disposition === 'persistent outage') throw new CodexAccountLookupError(true);
          refreshSignal = signal;
          await held;
          return identity;
        },
        async login() {},
      });
      sub.after(() => { complete(); service.dispose(); });
      const check = service.verify('codex', work.id, controller.signal);
      await assert.rejects(check, disposition === 'cancel the check' ? { name: 'AbortError' } : /Could not read/);
      if (disposition === 'cancel the timer') controller.abort();
      sub.mock.timers.tick(10_000);
      await new Promise(resolve => setImmediate(resolve));
      if (disposition === 'dispose during the refresh') {
        assert.ok(refreshSignal);
        service.dispose();
        assert.equal(refreshSignal.aborted, true);
        complete();
        await new Promise(resolve => setImmediate(resolve));
      }
      sub.mock.timers.tick(60_000);
      assert.equal(calls, disposition === 'dispose during the refresh' || disposition === 'persistent outage' ? 2 : 1);
      assert.equal(store.get('codex', work.id).status, disposition === 'cancel the check' ? 'signed-in' : 'unknown');
    });
  }
});

test('login verification never retries the read or schedules account recovery', async t => {
  const { store, work, apply } = fixture(t);
  apply();
  let calls = 0, retry: boolean | undefined;
  const service = new ProviderAccountService(store, {
    async check(_, _directory, _current, _token, _signal, retryRead) {
      calls++;
      retry = retryRead;
      throw new CodexAccountLookupError(true);
    },
    async login() {},
  });
  t.after(() => service.dispose());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await service.command({ action: 'login', provider: 'codex', accountId: work.id });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]?.state, 'failed');
  assert.equal(retry, false);
  t.mock.timers.tick(60_000);
  assert.equal(calls, 1);
});

test('missing workspace metadata leaves a signed-in profile unverified without scheduling a retry', async t => {
  const { store, work, identity, apply } = fixture(t);
  const current = { key: 'current-key', label: 'Current', workspaceId: 'current-workspace' };
  store.verified('codex', 'current', current.key, current.label, undefined, current.workspaceId);
  apply();
  let reported: VerifiedIdentity | null = { ...identity, workspaceId: undefined };
  let calls = 0;
  const service = new ProviderAccountService(store, {
    async check(provider, _directory, isCurrent) {
      if (isCurrent) return provider === 'codex' ? { ...current, workspaceId: undefined } : null;
      calls++;
      return reported;
    },
    async login() {},
  });
  t.after(() => service.dispose());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = await service.command({ action: 'list', inspectCurrent: true });
  assert.equal(view.accounts.find(account => account.provider === 'codex' && account.id === 'current')?.status, 'unknown');
  assert.equal(store.get('codex', 'current').status, 'signed-in', 'passive inspection does not rewrite the record');
  for (const workspaceId of [undefined, '   ']) {
    reported = { ...identity, workspaceId };
    await assert.rejects(service.verify('codex', work.id), { name: 'AccountPolicyError', message: /usable workspace/ });
    assert.equal(store.get('codex', work.id).status, 'unknown');
    assert.equal(store.get('codex', work.id).workspaceId, identity.workspaceId);
  }
  t.mock.timers.tick(60_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);

  reported = null;
  await assert.rejects(service.verify('codex', work.id), { name: 'AccountSignInRequired' });
  assert.equal(store.get('codex', work.id).status, 'sign-in-needed');

  reported = { ...identity, workspaceId: 'other-workspace' };
  await assert.rejects(service.verify('codex', work.id), { name: 'AccountPolicyError', message: /different workspace/ });
  t.mock.timers.tick(60_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 4);
});
