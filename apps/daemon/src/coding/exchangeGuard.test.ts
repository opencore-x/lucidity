import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { RuntimeStore } from '../runtimeStore.js';
import { ExchangeGuard, exchangeTree } from './exchangeGuard.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'exchange-guard-'));
  const path = join(root, 'runtime.sqlite');
  const store = new RuntimeStore(path);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, path, store };
}

test('time is shared by concurrent execution, excludes idle time, and persists across restart', t => {
  const { store, path } = fixture(t);
  let clock = 0;
  const guard = new ExchangeGuard(store, 1000, () => clock);
  guard.admit('one', 1);
  assert.equal(guard.start('one'), 1000);
  clock = 200;
  assert.equal(guard.start('one'), 800);
  clock = 400;
  guard.end('one');
  clock = 700;
  guard.end('one');
  clock = 50_000;
  assert.equal(guard.status('one').remainingMs, 300);

  const reopened = new RuntimeStore(path);
  try {
    const restored = new ExchangeGuard(reopened, 2000, () => clock);
    assert.equal(restored.start('one'), 300);
    clock += 300;
    assert.equal(restored.status('one').stop, 'budget');
    assert.throws(() => restored.assertSend('one', 'reply'), /time budget/);
    restored.end('one');
    restored.admit('another', 1);
    assert.equal(restored.status('another').remainingMs, 2000);
  } finally {
    reopened.close();
  }
});

test('an exchange with outstanding execution closes on restart', t => {
  const { store, path } = fixture(t);
  const guard = new ExchangeGuard(store, 500, () => 0);
  guard.admit('active', 1);
  guard.start('active');
  const reopened = new RuntimeStore(path);
  try {
    const restored = new ExchangeGuard(reopened, 500, () => 1);
    assert.equal(restored.status('active').stop, 'interrupted');
    assert.throws(() => restored.start('active'), /interrupted/);
  } finally {
    reopened.close();
  }
});

test('legacy positions and follow-up debits survive retries, including a rolled back admission', t => {
  const { store } = fixture(t);
  store.set('agent-exchanges', 'legacy', 20);
  const guard = new ExchangeGuard(store);
  assert.equal(guard.assertSend('legacy', 'parent'), 21);
  assert.throws(() => store.transaction(() => {
    guard.admit('legacy', 21, 'parent');
    throw new Error('queue refused');
  }), /queue refused/);
  assert.equal(guard.assertSend('legacy', 'parent'), 21);
  store.transaction(() => guard.admit('legacy', 21, 'parent'));
  const restored = new ExchangeGuard(store);
  assert.throws(() => restored.assertSend('legacy', 'parent'), /one follow-up/);
  assert.equal(restored.assertSend('legacy', 'another-turn'), 22);
  restored.recordRound('legacy', 'first-result', 21);
  restored.recordRound('legacy', 'first-result', 21);
  assert.equal(restored.status('legacy').stalledRounds, 1);
});

test('new observed failure categories reset stalls, and the same failure on the same tree stops early', t => {
  const { store } = fixture(t);
  const guard = new ExchangeGuard(store);
  const tree = { participant: 'worker', before: 'tree-a', after: 'tree-a' };
  guard.recordRound('one', 'first', 1, [tree]);
  guard.recordRound('one', 'second', 2, [tree]);
  assert.equal(guard.status('one').stalledRounds, 2);
  guard.recordRound('one', 'third', 3, [{ ...tree, failure: 'tool:shell' }]);
  assert.equal(guard.status('one').stalledRounds, 0);
  guard.recordRound('one', 'fourth', 4, [{ ...tree, failure: 'provider:busy' }]);
  assert.equal(guard.status('one').stalledRounds, 0);
  guard.recordRound('one', 'fifth', 5, [{ ...tree, failure: 'provider:busy' }]);
  assert.equal(guard.status('one').stop, 'repeated');
});

test('hashes actual Git content and stops on a return to an earlier tree', t => {
  const { root, store } = fixture(t);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
  git('init', '-q');
  const commit = (text: string, message: string) => {
    writeFileSync(join(root, 'fixture'), text);
    git('add', 'fixture');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'core.hooksPath=/dev/null',
      'commit', '-q', '--allow-empty', '-m', message);
    return exchangeTree(root);
  };
  const initial = commit('one', 'start');
  assert.ok(initial);
  assert.equal(commit('one', 'different commit metadata'), initial);
  const next = commit('two', 'forward');
  const reverted = commit('one', 'restore earlier content');
  assert.equal(reverted, initial);
  const guard = new ExchangeGuard(store);
  guard.recordRound('one', 'first', 1, [{ participant: 'worker', before: initial, after: next }]);
  guard.recordRound('one', 'second', 2, [{ participant: 'worker', before: next, after: reverted }]);
  assert.equal(guard.status('one').stop, 'cycle');
});

for (const reason of ['completed', 'blocked', 'approval', 'interrupted'] as const) {
  test(`an exchange stopped for ${reason} cannot admit another automatic turn`, t => {
    const { store } = fixture(t);
    const guard = new ExchangeGuard(store);
    guard.admit('one', 1);
    guard.stop('one', reason);
    assert.equal(guard.status('one').stop, reason);
    assert.throws(() => guard.start('one'), new RegExp(guard.status('one').reason!.split('.')[0]!));
    assert.throws(() => guard.assertSend('one', 'parent'), new RegExp(guard.status('one').reason!.split('.')[0]!));
  });
}

test('a completed exchange keeps its remaining time for closing work and stays closed to sends', t => {
  const { store, path } = fixture(t);
  let clock = 0;
  const guard = new ExchangeGuard(store, 1000, () => clock);
  guard.admit('done', 1);
  guard.start('done');
  clock = 300;
  guard.stop('done', 'completed');
  guard.end('done');
  assert.equal(guard.status('done').stop, 'completed');
  assert.throws(() => guard.start('done'), /finished its authorized work/);
  assert.throws(() => guard.assertSend('done', 'reply'), /finished its authorized work/);
  assert.equal(guard.closingStatus('done').stop, undefined);
  assert.equal(guard.start('done', undefined, true), 700);
  clock = 500;
  assert.equal(guard.start('done', undefined, true), 500, 'overlapping closing work shares one clock');
  clock = 1100;
  assert.equal(guard.closingStatus('done').stop, 'budget');
  guard.end('done');
  guard.end('done');
  assert.equal(guard.status('done').stop, 'completed');
  assert.equal(guard.closingStatus('done').stop, 'budget');
  assert.throws(() => guard.start('done', undefined, true), /time budget/);

  guard.admit('paused', 1);
  guard.stop('paused', 'approval');
  assert.equal(guard.closingStatus('paused').stop, 'approval');
  assert.throws(() => guard.start('paused', undefined, true), /human approval/);

  guard.admit('crashed', 1);
  guard.start('crashed');
  guard.stop('crashed', 'completed');
  const reopened = new RuntimeStore(path);
  try {
    const restored = new ExchangeGuard(reopened, 1000, () => clock);
    assert.equal(restored.status('crashed').stop, 'completed');
    assert.equal(restored.closingStatus('crashed').stop, 'interrupted');
    assert.throws(() => restored.start('crashed', undefined, true), /interrupted/);
  } finally {
    reopened.close();
  }
});
