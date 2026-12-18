import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderAccountsRouting } from '@lucidity/shared';
import { ProviderAccountStore } from './store.js';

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
  assert.throws(() => store.assertCodexIdentity(work.id, 'wrong'), /verify/);
  assert.throws(() => store.assertCodexIdentity('current', undefined), /verify/);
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
  git('-C', repo, 'remote', 'set-url', 'origin', 'https://github.com/other/app');
  assert.throws(() => store.selection('codex', store.repository(linked), work.id), /only run/);
  git('-C', repo, 'remote', 'set-url', '--add', 'origin', 'https://github.com/flowbi/app');
  assert.throws(() => store.repository(linked), /origin/);
  git('-C', repo, 'remote', 'remove', 'origin');
  assert.throws(() => store.repository(linked), /origin/);
});
