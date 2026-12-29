import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountRoutes, type RouteTarget } from './exclusiveAccount.js';

type List = Parameters<AccountRoutes['refresh']>[1];
type View = Awaited<ReturnType<List>>;
type Route = NonNullable<View['workspaceRoutes']>[number];
const rule = { provider: 'codex', accountId: 'current', scope: 'organization', target: 'github.com/example', exclusive: true } as const;
const main = { id: 'main', repoId: 'repo', revision: '8', session: 'session' };
const worker = { id: 'worker', repoId: 'repo', workerId: 'worker', revision: '0' };
const exclusive: Route = { repoId: main.repoId, state: 'exclusive', revision: '8', accountId: 'current' };

function view(...workspaceRoutes: Route[]): View {
  return { revision: 1, exclusiveSupported: true, logins: [], workspaceRoutes,
    routing: { defaults: { claude: 'current', codex: '01900000-0000-7000-8000-000000000001' }, rules: [rule] },
    accounts: [
      { id: 'current', provider: 'claude', label: 'Other', source: 'current', status: 'signed-in' },
      { id: 'current', provider: 'codex', label: 'Research', source: 'current', status: 'signed-in', identity: 'private' },
    ] };
}

test('Main and workers have separate routes, including ordinary and conflicting pins outside the lock', async () => {
  const routes = new AccountRoutes();
  const response = view(exclusive, { ...worker, state: 'ordinary' });
  await routes.refresh([main, worker], async command => {
    assert.deepEqual(command, { action: 'list', workspaces: [{ repoId: 'repo' }, { repoId: 'repo', workerId: 'worker' }] });
    return response;
  }, 'reset');
  assert.deepEqual(routes.get(main), { state: 'ready', id: 'current', label: 'Research' });
  assert.equal(routes.get(worker), undefined);
  await routes.refresh([main, worker], async () => view({ ...exclusive, state: 'conflict' }, { ...worker, state: 'conflict' }), 'poll');
  assert.deepEqual(routes.get(main), { state: 'conflict', id: 'current', label: 'Research' });
  assert.deepEqual(routes.get(worker), { state: 'conflict' });
});

test('never infer a route from missing, ambiguous, unknown or outdated responses', async () => {
  const routes = new AccountRoutes();
  for (const data of [view(), view(exclusive, exclusive), view({ ...exclusive, state: 'unknown' }),
    view({ ...exclusive, revision: '7' }), view({ ...exclusive, revision: undefined }),
    view({ ...exclusive, accountId: 'other' }), view({ ...exclusive, workerId: 'worker' })]) {
    await routes.refresh([main], async () => data, 'reset');
    assert.equal(routes.get(main)?.state, 'repository-unknown');
  }
  await routes.refresh([main], async () => view(exclusive), 'reset');
  assert.equal(routes.get({ ...main, revision: '9' })?.state, 'checking');
  assert.equal(routes.get({ ...main, session: 'different' })?.state, 'checking');
  await routes.refresh([main], async () => ({ ...view(exclusive), revision: 0 }), 'poll');
  assert.equal(routes.get(main)?.state, 'unavailable');
});

test('only the same verified ordinary conversation can buffer a draft during revalidation', async () => {
  const routes = new AccountRoutes();
  const ordinary = { ...worker, state: 'ordinary' } as const;
  const list = async () => view(exclusive, ordinary);
  assert.equal(routes.canSaveOrdinary(worker), false);
  await routes.refresh([main, worker], list, 'reset');
  routes.invalidate(worker.id);
  assert.equal(routes.get(worker)?.state, 'checking');
  assert.equal(routes.canSaveOrdinary(worker), true);
  await routes.refresh([main, worker], list, 'changed');
  routes.disconnect();
  const reconnect = routes.refresh([main, worker], list, 'reconnect');
  assert.equal(routes.get(worker)?.state, 'checking');
  assert.equal(routes.canSaveOrdinary(worker), true);
  for (const target of [main, { ...worker, session: 'other' }, { ...worker, revision: '1' },
    { ...worker, workerId: 'other' }, { ...worker, repoId: 'other' }])
    assert.equal(routes.canSaveOrdinary(target), false);
  await reconnect;
  assert.equal(routes.get(worker), undefined);
  const reset = routes.refresh([main, worker], list, 'reset');
  assert.equal(routes.canSaveOrdinary(worker), false, 'account edits require fresh verification');
  await reset;
  await routes.refresh([main, worker], async () => { throw Error('unavailable'); }, 'poll');
  assert.equal(routes.needsRetry, true);
  assert.equal(routes.canSaveOrdinary(worker), true);
  assert.equal(routes.canSaveOrdinary({ ...worker, session: 'changed' }), false);
  assert.equal(routes.canSaveOrdinary(main), false);
  assert.deepEqual(routes.get(main), { state: 'unavailable' });
  assert.deepEqual(routes.displayWhileChecking(main, true), { id: 'current', label: 'Research (unverified)' });
  assert.equal(routes.displayWhileChecking(worker, true), undefined);
  assert.equal(routes.get(worker)?.state, 'unavailable');
  await routes.refresh([main, worker], list, 'poll');
  assert.equal(routes.needsRetry, false);
  assert.equal(routes.get(worker), undefined);
  await routes.refresh([main, worker], async () => { throw Error('reset failed'); }, 'reset');
  assert.equal(routes.canSaveOrdinary(worker), false);
});

test('an unknown worker route allows local drafts only on a previously verified ordinary scope', async () => {
  const routes = new AccountRoutes();
  const ordinary = { ...worker, state: 'ordinary' } as const;
  const unknown = { ...worker, state: 'unknown' } as const;
  await routes.refresh([main, worker], async () => view(exclusive, ordinary), 'reset');
  await routes.refresh([main, worker], async () => view(exclusive, unknown), 'reconnect');
  assert.equal(routes.get(worker)?.state, 'repository-unknown');
  assert.equal(routes.canSaveOrdinary(worker), true);
  assert.equal(routes.isVerifiedOrdinary(worker), false);
  assert.equal(routes.canSaveOrdinary({ ...worker, session: 'new' }), false);
  assert.equal(routes.canSaveOrdinary(main), false);
  routes.invalidate(main.id);
  await routes.refresh([main, worker], async command => {
    assert.deepEqual(command.workspaces, [{ repoId: main.repoId }]);
    return view(exclusive);
  }, 'changed');
  assert.equal(routes.get(worker)?.state, 'repository-unknown');
  await routes.refresh([main, worker], async command => {
    assert.deepEqual(command.workspaces, [{ repoId: worker.repoId, workerId: worker.workerId }]);
    return view(ordinary);
  }, 'retry');
  assert.equal(routes.isVerifiedOrdinary(worker), true);
  assert.equal(routes.get(main)?.state, 'ready');
  await routes.refresh([main, worker], async () => view(exclusive, unknown), 'reset');
  assert.equal(routes.canSaveOrdinary(worker), false);
});

test('a previous session or a late list reply cannot overwrite a newer conflict', async () => {
  const routes = new AccountRoutes();
  let release!: (data: View) => void;
  const pending = routes.refresh([main], () => new Promise(resolve => { release = resolve; }), 'reset');
  const changed = { ...main, session: 'new' };
  await routes.refresh([changed], async () => view({ ...exclusive, state: 'conflict' }), 'reset');
  release(view(exclusive));
  await pending;
  assert.equal(routes.get(changed)?.state, 'conflict');
  assert.equal(routes.get(main)?.state, 'checking');
});

test('the display label survives reconnects without authorizing an old or out-of-scope route', async () => {
  const routes = new AccountRoutes();
  await routes.refresh([main], async () => view(exclusive), 'reset');
  for (let cycle = 0; cycle < 20; cycle++) {
    routes.disconnect();
    assert.equal(routes.displayWhileChecking(main, false)?.label, 'Research (last verified)');
    let release!: (data: View) => void;
    const pending = routes.refresh([main], () => new Promise(resolve => { release = resolve; }), 'reconnect');
    assert.equal(routes.displayWhileChecking(main, true)?.label, 'Research (checking)');
    assert.deepEqual(routes.get(main), { state: 'checking' });
    assert.equal(routes.canSaveOrdinary(main), false);
    for (const target of [{ ...main, revision: 'new' }, { ...main, repoId: 'other' }, { ...main, session: 'other' }])
      assert.equal(routes.displayWhileChecking(target, true), undefined);
    release(view(exclusive));
    await pending;
    assert.equal(routes.displayWhileChecking(main, true), undefined);
    assert.equal(routes.get(main)?.state, 'ready');
  }
  await routes.refresh([main], async () => { throw Error('Unavailable after reconnect'); }, 'reconnect');
  assert.equal(routes.displayWhileChecking(main, true)?.label, 'Research (unverified)');
  assert.deepEqual(routes.get(main), { state: 'unavailable' });
  await routes.refresh([main], async () => view({ ...exclusive, state: 'ordinary', accountId: undefined }), 'reset');
  assert.equal(routes.displayWhileChecking(main, false), undefined);
});

test('offline and checking labels retain failures without claiming prior verification', async () => {
  const signedOut = view(exclusive);
  signedOut.accounts[1]!.status = 'sign-in-needed';
  const unverified = view(exclusive);
  unverified.accounts[1]!.status = 'unknown';
  const missingAccount = { ...view(exclusive), accounts: [] };
  for (const [response, label, state] of [
    [view({ ...exclusive, state: 'conflict' }), 'Research (account conflict)', 'conflict'],
    [view({ ...exclusive, state: 'conflict', accountId: undefined }), 'Account conflict', 'conflict'],
    [signedOut, 'Research (sign-in required)', 'signed-out'],
    [unverified, 'Research (unverified)', 'unverified'],
    [missingAccount, 'Account verification required', 'unverified'],
  ] as const) {
    const routes = new AccountRoutes();
    await routes.refresh([main], async () => response, 'reset');
    assert.equal(routes.get(main)?.state, state);
    routes.disconnect();
    assert.equal(routes.displayWhileChecking(main, false)?.label, label);
    const pending = routes.refresh([main], async () => response, 'reconnect');
    assert.deepEqual(routes.get(main), { state: 'checking' });
    assert.equal(routes.displayWhileChecking(main, true)?.label, label);
    assert.equal(routes.displayWhileChecking({ ...main, revision: '9' }, false), undefined);
    await pending;
  }
});

test('mask email labels, use Personal for the default and keep pin conflicts ahead of sign-in prompts', async () => {
  const routes = new AccountRoutes();
  const data = view(exclusive);
  const codex = data.accounts[1];
  const read = async () => {
    await routes.refresh([main], async () => data, 'poll');
    return routes.get(main);
  };
  codex.label = 'Current computer account';
  assert.equal((await read())?.label, 'Personal');
  codex.label = 'Build example@work.test';
  assert.equal((await read())?.label, 'Build e•••@work.test');
  codex.status = 'unknown';
  assert.equal((await read())?.state, 'unverified');
  codex.status = 'sign-in-needed';
  assert.equal((await read())?.state, 'signed-out');
  data.logins.push({ ...rule, id: 'pending', state: 'waiting', message: '', expiresAt: 1 });
  assert.equal((await read())?.state, 'unverified');
  data.workspaceRoutes = [{ ...exclusive, state: 'conflict' }];
  assert.equal((await read())?.state, 'conflict');
  data.accounts.pop();
  assert.deepEqual(await read(), { state: 'conflict' });
});

test('batch 65 scopes, refresh only changed sessions and stop after one unlocked response', async () => {
  const routes = new AccountRoutes();
  const targets: RouteTarget[] = Array.from({ length: 65 }, (_, index) => ({ ...main, id: String(index), repoId: String(index) }));
  const sizes: number[] = [];
  const list: List = async ({ workspaces = [] }) => {
    sizes.push(workspaces.length);
    return view(...workspaces.map(scope => ({ ...exclusive, ...scope })));
  };
  await routes.refresh(targets, list, 'reset');
  assert.deepEqual(sizes, [32, 32, 1]);
  assert.ok(targets.every(target => routes.get(target)?.state === 'ready'));
  targets[2] = { ...targets[2], session: 'changed' };
  routes.invalidate(targets[3].id);
  await routes.refresh(targets, list, 'changed');
  await routes.refresh(targets, list, 'changed');
  assert.deepEqual(sizes, [32, 32, 1, 2]);
  await routes.refresh(targets, async command => {
    const data = await list(command);
    data.routing.rules = [];
    delete data.exclusiveSupported;
    return data;
  }, 'poll');
  assert.deepEqual(sizes, [32, 32, 1, 2, 32]);
  assert.ok(targets.every(target => !routes.get(target)));
});

test('a rule revision change during a partial read revalidates the rest of the sidebar', async () => {
  const routes = new AccountRoutes();
  await routes.refresh([main, worker], async () => view(exclusive, { ...worker, state: 'ordinary' }), 'reset');
  routes.invalidate(worker.id);
  const sizes: number[] = [];
  await routes.refresh([main, worker], async ({ workspaces = [] }) => {
    sizes.push(workspaces.length);
    return { ...view({ ...exclusive, state: 'conflict' }, { ...worker, state: 'ordinary' }), revision: 2 };
  }, 'changed');
  assert.deepEqual(sizes, [1, 2]);
  assert.equal(routes.get(main)?.state, 'conflict');
  assert.equal(routes.get(worker), undefined);
});

test('unsupported or inconsistent batches cannot unlock a protected conversation', async () => {
  const routes = new AccountRoutes();
  const targets = Array.from({ length: 33 }, (_, i) => ({ ...main, id: String(i), repoId: String(i) }));
  let revision = 0;
  await routes.refresh(targets, async () => ({ ...view(exclusive), revision: ++revision }), 'reset');
  assert.equal(routes.get(targets[0])?.state, 'unavailable');
  await routes.refresh([main], async () => ({ ...view(exclusive), exclusiveSupported: undefined }), 'reset');
  assert.equal(routes.get(main)?.state, 'unavailable');
});

test('an early read unlocks only its conversations, from this connection and the current rules', async () => {
  const routes = new AccountRoutes();
  const ordinary = { ...worker, state: 'ordinary' } as const;
  await routes.refresh([main, worker], async () => view(exclusive, ordinary), 'reset');
  routes.disconnect();
  let finish!: () => void;
  const full = routes.refresh([main, worker], () => new Promise(resolve => { finish = () => resolve(view(exclusive, ordinary)); }), 'reconnect');
  assert.equal(routes.get(worker)?.state, 'checking');
  await routes.check([worker], async command => {
    assert.deepEqual(command, { action: 'list', workspaces: [{ repoId: 'repo', workerId: 'worker' }] });
    return view(ordinary);
  });
  assert.equal(routes.get(worker), undefined);
  assert.equal(routes.awaits(worker), false);
  assert.equal(routes.get(main)?.state, 'checking');
  assert.equal(routes.get({ ...worker, session: 'another' })?.state, 'checking');
  finish(); await full;
  assert.equal(routes.get(main)?.state, 'ready');

  // A reply asked for before a drop says nothing about the new connection.
  routes.disconnect();
  void routes.refresh([main, worker], () => new Promise<View>(() => {}), 'reconnect');
  const answer: { give?: () => void } = {};
  const stale = routes.check([worker], () => new Promise(resolve => { answer.give = () => resolve(view(ordinary)); }));
  routes.disconnect();
  answer.give!();
  assert.equal(await stale, false);
  assert.equal(routes.get(worker)?.state, 'checking');
});

test('a changed rule drops early answers, and no locks at all settles every conversation', async () => {
  const routes = new AccountRoutes();
  const ordinary = { ...worker, state: 'ordinary' } as const;
  await routes.refresh([main, worker], async () => view(exclusive, ordinary), 'reset');
  routes.disconnect();
  void routes.refresh([main, worker], () => new Promise<View>(() => {}), 'reconnect');
  await routes.check([worker], async () => view(ordinary));
  await routes.check([main], async () => ({ ...view(exclusive), revision: 2 }));
  assert.equal(routes.get(main)?.state, 'ready');
  assert.equal(routes.get(worker)?.state, 'checking');
  assert.equal(routes.canSaveOrdinary(worker), true, 'the prior ordinary route permits a local save during reconnect');
  assert.equal(routes.isVerifiedOrdinary(worker), false);
  await assert.rejects(routes.check([worker], async () => view(ordinary)), /changed/);
  await assert.rejects(routes.check([worker], async () => ({ ...view(ordinary), revision: 2, exclusiveSupported: undefined })), /Unsupported/);
  assert.equal(await routes.check([worker], async () => ({ ...view(), revision: 3, routing: { ...view().routing, rules: [] } })), true);
  assert.equal(routes.get(worker), undefined);
  assert.equal(routes.get(main), undefined);
});

test('a rule revision from an early reply is not a prior ordinary verification', async () => {
  const routes = new AccountRoutes();
  void routes.refresh([main, worker], () => new Promise<View>(() => {}), 'reconnect');
  await routes.check([main], async () => view(exclusive));
  assert.equal(routes.get(worker)?.state, 'checking');
  assert.equal(routes.canSaveOrdinary(worker), false);
});
