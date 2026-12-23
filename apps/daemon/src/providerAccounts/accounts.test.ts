import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HealthAwareExecutor, ProviderRouter, decodeSession, encodeSession, ProviderFallback } from '@lucidity/runtime';
import { ProviderAccountStore } from './store.js';
import { ProviderAccountService, type AccountDriver } from './service.js';
import { AccountExecutor } from './executor.js';
import { ModelCatalog } from '../models/modelCatalog.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'accounts-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  return new ProviderAccountStore(root);
}

test('model discovery and execution use the same profile; resumed and legacy sessions keep affinity', async t => {
  const store = fixture(t), calls: string[] = [];
  const work = store.add('codex', 'Work');
  store.route(store.view().revision, { defaults: { claude: 'current', codex: work.id }, rules: [] });
  const executor = new AccountExecutor('codex', store, id => new HealthAwareExecutor({ name: id,
    models: async () => { calls.push('models:' + id); return [{ id: 'model', label: 'Model', efforts: [], isDefault: true }]; },
    run: async () => { calls.push('run:' + id); return { text: 'done', sessionId: 'native' }; },
  }), async () => {}, () => false);
  const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'codex' }));
  const first = await router.run({ userPrompt: 'test', noTools: true });
  assert.equal(decodeSession(first.sessionId!).accountId, work.id);
  assert.deepEqual(calls, ['models:' + work.id, 'run:' + work.id]);
  store.route(store.view().revision, { defaults: { claude: 'current', codex: 'current' }, rules: [] });
  await router.run({ userPrompt: 'continue', noTools: true, resume: first.sessionId });
  assert.equal(calls.at(-1), 'run:' + work.id);
  await router.run({ userPrompt: 'legacy', noTools: true, resume: encodeSession({ provider: 'codex', id: 'old' }) });
  assert.equal(calls.at(-1), 'run:current');
});

test('managed profiles do not cross-provider fallback, including scheduled jobs', async t => {
  const store = fixture(t), work = store.add('codex', 'Work');
  store.route(store.view().revision, { defaults: { claude: 'current', codex: work.id }, rules: [] });
  const account = new AccountExecutor('codex', store, () => new HealthAwareExecutor({ name: 'codex', models: async () => [{ id: 'model', label: 'Model', efforts: [], isDefault: true }], run: async () => { throw Error('Usage limit reached'); } }), async () => {}, () => false);
  let fallbackCalls = 0;
  const router = new ProviderRouter({ codex: account, claude: { name: 'personal', run: async () => { fallbackCalls++; return { text: 'unexpected' }; } } }, () => ({ provider: 'codex' }));
  const job = new ProviderFallback({ executor: router, enabled: () => true, provider: () => 'codex', health: () => ({ auth: 'authenticated', allowance: 'available' }) });
  await assert.rejects(router.run({ userPrompt: 'private work', noTools: true }));
  await assert.rejects(job.run('work', { userPrompt: 'private work', noTools: true }));
  assert.equal(fallbackCalls, 0);
  const reverse = new ProviderRouter({ codex: account, claude: { name: 'personal', run: async () => { throw Error('Usage limit reached'); } } }, () => ({ provider: 'claude' }));
  assert.equal(reverse.allowsAutomaticFallback({ userPrompt: 'personal' }), false, 'personal context cannot silently move into a managed work default');
  assert.equal(account.health().accountScoped, true);
});

test('an inconclusive account check blocks fallback while a confirmed sign-out allows it on an unrestricted route', async t => {
  const store = fixture(t);
  store.verified('codex', 'current', 'personal', 'Personal');
  let offline = true;
  const service = new ProviderAccountService(store, {
    async check() {
      if (offline) throw new Error('Disconnected');
      return null;
    },
    async login() {},
  });
  const codex = new AccountExecutor('codex', store, () => assert.fail('unverified account'),
    id => service.verify('codex', id), () => false);
  t.after(() => service.dispose());
  t.after(() => codex.dispose());
  const prompts: string[] = [];
  const router = new ProviderRouter({ codex, claude: {
    name: 'alternate',
    async run(input) { prompts.push(input.userPrompt); return { text: 'done' }; },
  } }, () => ({ provider: 'codex' }));
  await assert.rejects(router.run({ userPrompt: 'private', noTools: true }), { name: 'AccountPolicyError' });
  assert.equal(store.get('codex', 'current').status, 'unknown');
  offline = false;
  await router.run({ userPrompt: 'allowed', noTools: true });
  assert.deepEqual(prompts, ['allowed']);
});

test('login challenges are cancellable, profiles stay isolated and failed verification is not success', async t => {
  const store = fixture(t), seen: string[] = [];
  let wrong = false;
  const driver: AccountDriver = {
    check: async (_provider, directory) => { seen.push(directory); return { key: wrong ? 'other' : 'work', label: 'Work identity' }; },
    login: async (_provider, directory, update, signal) => {
      seen.push(directory); update({ code: '1234', url: 'https://auth.openai.com/codex/device' });
      await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true }));
    },
  };
  const service = new ProviderAccountService(store, driver); t.after(() => service.dispose());
  const account = store.add('codex', 'Work');
  await service.verify('codex', account.id);
  wrong = true;
  await assert.rejects(service.verify('codex', account.id), /different account/);
  assert.equal(store.get('codex', account.id).status, 'sign-in-needed');
  const view = await service.command({ action: 'login', provider: 'codex', accountId: account.id });
  assert.equal(view.logins[0]!.state, 'waiting');
  await assert.rejects(service.command({ action: 'login', provider: 'codex', accountId: account.id }), /already/);
  await service.command({ action: 'cancel', loginId: view.logins[0]!.id });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]!.state, 'cancelled');
  assert.equal(service.view().logins[0]!.code, undefined);
  assert.ok(seen.every(directory => directory === store.directory('codex', account.id)));
  await assert.rejects(service.command({ action: 'login', provider: 'codex', accountId: 'current' }), /separate profile/);
});

test('Codex CLI sign-in verifies the current and isolated profiles without switching routing or replacing an existing sign-in', async t => {
  const store = fixture(t), work = store.add('codex', 'Work');
  const authenticated = new Set<string>();
  const started: string[] = [];
  let finish!: () => void;
  const service = new ProviderAccountService(store, {
    codexCliLogin: true,
    async check(_provider, directory) { return authenticated.has(directory) ? { key: directory, label: 'signed-in@example.test' } : null; },
    async login(provider, directory, _update, _signal, current, io) {
      assert.equal(provider, 'codex'); assert.equal(io?.mode, 'cli');
      assert.equal(directory, store.directory('codex', current ? 'current' : work.id));
      started.push(directory);
      await new Promise<void>(resolve => { finish = resolve; });
      authenticated.add(directory);
    },
  });
  t.after(() => service.dispose());
  const current = { action: 'loginCli', provider: 'codex', accountId: 'current' } as const;
  const secondary = { ...current, accountId: work.id };
  const launch = await service.command(current);
  assert.equal(launch.codexCliLogin, true);
  assert.equal(launch.logins[0]?.method, 'cli');
  await assert.rejects(service.command(secondary), /other Codex CLI sign-in/);
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]?.state, 'complete');
  await service.command(secondary);
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.get('codex', work.id).status, 'signed-in');
  assert.equal(store.view().routing.defaults.codex, 'current');
  await service.command(current);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started.length, 2);
  assert.equal(service.view().logins.at(-1)?.state, 'complete');
});

test('opening account settings inspects both terminal sign-ins without binding their identities', async t => {
  const store = fixture(t);
  const checked: string[] = [];
  let signedIn = true;
  const service = new ProviderAccountService(store, {
    async check(provider, _directory, current) {
      assert.equal(current, true);
      checked.push(provider);
      return signedIn ? { key: provider, label: `${provider}@example.test` } : null;
    },
    async login() {},
  });
  const command = { action: 'list', inspectCurrent: true } as const;
  const [view, concurrent] = await Promise.all([service.command(command), service.command(command)]);
  assert.deepEqual(checked.sort(), ['claude', 'codex']);
  assert.deepEqual(concurrent, view);
  assert.deepEqual(view.accounts.map(account => account.identity), ['claude@example.test', 'codex@example.test']);
  assert.equal(view.revision, 0);
  assert.equal(store.get('claude', 'current').identityKey, undefined);
  assert.equal(store.get('codex', 'current').identityKey, undefined);
  assert.equal((await service.command({ action: 'list' })).accounts[0]?.status, 'signed-in');
  signedIn = false;
  assert.equal((await service.command(command)).accounts[0]?.status, 'sign-in-needed');
  assert.equal(store.get('claude', 'current').status, 'unknown');
});

test('current Claude sign-in verifies its native profile and keeps its routing', async t => {
  const store = fixture(t);
  const identity = { key: 'native-account', label: 'person@example.test', plan: 'Claude Max' };
  let reported: typeof identity | null = null;
  let checkFailed = false;
  let finishLogin!: () => void;
  const loginFinished = new Promise<void>(resolve => { finishLogin = resolve; });
  const service = new ProviderAccountService(store, {
    async check() {
      if (checkFailed) throw Error('Provider unreachable');
      return reported;
    },
    async login(provider, directory, update, _signal, current) {
      assert.equal(provider, 'claude');
      assert.equal(directory, store.directory('claude', 'current'));
      assert.equal(current, true);
      update({ message: 'Finish in browser' });
      await loginFinished;
    },
  });
  t.after(() => service.dispose());
  const check = { action: 'check', provider: 'claude', accountId: 'current' } as const;
  await service.command(check);
  assert.equal(store.get('claude', 'current').status, 'sign-in-needed');
  const started = await service.command({ ...check, action: 'login' });
  assert.equal(started.logins[0]?.message, 'Finish in browser');
  reported = identity;
  finishLogin();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]?.state, 'complete');
  assert.equal(store.get('claude', 'current').identity, identity.label);
  assert.equal(store.get('claude', 'current').plan, identity.plan);
  assert.equal(store.view().routing.defaults.claude, 'current');
  checkFailed = true;
  await assert.rejects(service.command(check), /Could not verify/);
  assert.equal(store.get('claude', 'current').status, 'unknown');
  checkFailed = false;
  reported = null;
  await service.command(check);
  assert.equal(store.get('claude', 'current').status, 'sign-in-needed');
  await assert.rejects(service.verify('claude', 'current'), /Sign in to this account/);
});

test('changing defaults while a work turn fails cannot enable personal fallback', async t => {
  const store = fixture(t), work = store.add('codex', 'Work');
  store.route(store.view().revision, { defaults: { claude: 'current', codex: work.id }, rules: [] });
  let personalCalls = 0;
  const account = new AccountExecutor('codex', store, () => new HealthAwareExecutor({ name: 'work',
    models: async () => [{ id: 'model', label: 'Model', efforts: [], isDefault: true }],
    run: async () => {
      store.route(store.view().revision, { defaults: { claude: 'current', codex: 'current' }, rules: [] });
      throw Error('Usage limit reached');
    },
  }), async () => {}, () => false);
  const router = new ProviderRouter({ codex: account, claude: { name: 'personal', run: async () => { personalCalls++; return { text: 'wrong account' }; } } }, () => ({ provider: 'codex' }));
  await assert.rejects(router.run({ userPrompt: 'work', noTools: true }), /limit/);
  assert.equal(personalCalls, 0);
});

test('cancellation during identity verification cannot report login success', async t => {
  const store = fixture(t), account = store.add('codex', 'Work');
  let finishCheck!: (value: { key: string; label: string }) => void;
  const checked = new Promise<{ key: string; label: string }>(resolve => { finishCheck = resolve; });
  let beginCheck!: () => void;
  const entered = new Promise<void>(resolve => { beginCheck = resolve; });
  const service = new ProviderAccountService(store, {
    login: async () => {},
    check: () => { beginCheck(); return checked; },
  });
  t.after(() => service.dispose());
  const view = await service.command({ action: 'login', provider: 'codex', accountId: account.id });
  await entered;
  await service.command({ action: 'cancel', loginId: view.logins[0]!.id });
  finishCheck({ key: 'work', label: 'Work' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]!.state, 'cancelled');
  assert.equal(store.get('codex', account.id).status, 'unknown');
});

test('terminal input reaches only a waiting sign-in and its output is cleared afterwards', async t => {
  const store = fixture(t), typed: string[] = [];
  let finish!: () => void;
  const driver: AccountDriver = {
    check: async () => ({ key: 'work', label: 'Work identity' }),
    login: async (_provider, _directory, update, _signal, _current, io) => {
      io?.onInput(data => typed.push(data));
      update({ output: 'Paste code here if prompted >', url: 'https://claude.ai/oauth/authorize?x=1' });
      await new Promise<void>(resolve => { finish = resolve; });
    },
  };
  const service = new ProviderAccountService(store, driver); t.after(() => service.dispose());
  const account = store.add('claude', 'Work');
  const view = await service.command({ action: 'login', provider: 'claude', accountId: account.id });
  const loginId = view.logins[0]!.id;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.view().logins[0]!.output, 'Paste code here if prompted >');
  await service.command({ action: 'input', loginId, data: 'abc123\r' });
  assert.deepEqual(typed, ['abc123\r']);
  finish();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(service.view().logins[0]!.state, 'complete');
  assert.equal(service.view().logins[0]!.output, undefined);
  await assert.rejects(service.command({ action: 'input', loginId, data: 'late' }), /No sign-in is waiting/);
});

test('cached models are served without a provider query, per account, and a failed refresh keeps the last list', async t => {
  const store = fixture(t), work = store.add('codex', 'Work'), calls: string[] = [];
  store.route(store.view().revision, { defaults: { claude: 'current', codex: work.id }, rules: [] });
  let failing = false;
  let clock = 0;
  const cache = new ModelCatalog({ freshMs: 1000, now: () => clock });
  const executor = new AccountExecutor('codex', store, id => new HealthAwareExecutor({ name: id,
    models: async () => { calls.push(id); if (failing) throw new Error('timed out'); return [{ id: 'model-' + id, label: 'Model', efforts: [], isDefault: true }]; },
    run: async () => ({ text: 'done' }),
  }), async () => {}, () => false, { cache, decorate: models => models.map(model => ({ ...model, label: 'Decorated' })) });
  assert.deepEqual((await executor.models()).map(model => [model.id, model.label]), [['model-' + work.id, 'Decorated']]);
  failing = true; clock = 5000;
  assert.deepEqual((await executor.models()).map(model => model.id), ['model-' + work.id], 'stale list returned while the refresh fails');
  const key = cache.key('codex', work.id);
  assert.equal(cache.snapshot(key)!.models[0]!.label, 'Model', 'decoration is applied on read, not stored');
  for (let i = 0; i < 100 && !cache.snapshot(key)!.error; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(cache.snapshot(key)!.error, 'timed out');
  assert.equal(calls.length, 2);
  executor.warmModels();
  assert.equal(calls.length, 2, 'a recent failure is left alone');
});

test('concurrent Codex callers share only the live identity check without restarting a failed check', async t => {
  const store = fixture(t);
  const work = store.add('codex', 'Work');
  store.verified('codex', work.id, 'work', 'Work');
  let calls = 0;
  const service = new ProviderAccountService(store, {
    async check(_, _directory, current) {
      if (current) return { key: 'personal', label: 'Personal' };
      if (++calls === 1) throw Error('connection lost');
      return { key: calls === 2 ? 'work' : 'different', label: 'Work' };
    },
    async login() {},
  });
  t.after(() => service.dispose());
  const pending = service.verify('codex', work.id);
  assert.equal(service.verify('codex', work.id), pending);
  await assert.rejects(pending, /Could not verify this account/);
  assert.equal(calls, 1);
  await Promise.all([service.verify('codex', work.id), service.verify('codex', 'current')]);
  assert.equal(calls, 2);
  assert.equal(store.get('codex', 'current').identity, 'Personal');
  await assert.rejects(service.verify('codex', work.id), /different account/);
  assert.equal(calls, 3);
  assert.equal(store.get('codex', work.id).status, 'sign-in-needed');
});
