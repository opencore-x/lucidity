import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { providerAccountTarget } from '@lucidity/shared';
import { ProviderAccountStore } from './store.js';

test('organization routing, repository overrides and session affinity survive restart', t => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new ProviderAccountStore(root);
  const work = store.add('codex', 'Work'), special = store.add('codex', 'Client A');
  store.route(store.view().revision, { defaults: { claude: 'current', codex: 'current' }, rules: [
    { scope: 'organization', target: 'https://github.com/Flowbi', provider: 'codex', accountId: work.id },
    { scope: 'repository', target: 'git@github.com:flowbi/special.git', provider: 'codex', accountId: special.id },
  ] });
  assert.equal(store.selection('codex', 'github.com/flowbi/new-repo').account.id, work.id);
  assert.equal(store.selection('codex', 'github.com/flowbi/special').account.id, special.id);
  assert.equal(store.selection('codex', 'github.com/flowbix/app').account.id, 'current');
  assert.equal(store.selection('codex', 'gitlab.com/flowbi/app').account.id, 'current');
  assert.throws(() => store.selection('claude', 'github.com/flowbi/app'), /restricts/);
  assert.throws(() => store.selection('codex', 'github.com/flowbi/app', 'current'), /new conversation/);
  assert.equal(new ProviderAccountStore(root).selection('codex', 'github.com/flowbi/app').account.id, work.id);
  assert.throws(() => store.remove('codex', work.id), /assignments/);
  assert.equal(statSync(join(root, 'accounts.json')).mode & 0o777, 0o600);
});

test('existing directories are references, identities cannot silently change, views redact host paths', t => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const existing = join(root, 'old'); mkdirSync(existing);
  const store = new ProviderAccountStore(join(root, 'store'), { codex: existing });
  assert.throws(() => store.add('codex', 'Duplicate', existing), /already connected/);
  const account = store.add('claude', 'Work', existing);
  store.verified('claude', account.id, 'private-stable-id', 'user@example.test');
  const revision = store.view().revision;
  store.verified('claude', account.id, 'private-stable-id', 'user@example.test');
  assert.equal(store.view().revision, revision);
  assert.throws(() => store.verified('claude', account.id, 'different', 'other@example.test'), /different account/);
  assert.ok(!JSON.stringify(store.view()).includes(existing));
  assert.ok(!JSON.stringify(store.view()).includes('private-stable-id'));
  store.remove('claude', account.id);
  assert.ok(statSync(existing).isDirectory());
  assert.ok(readFileSync(join(root, 'store/accounts.json'), 'utf8').includes('current'));
});

test('routing validates host boundaries, revisions and Git origins including worktrees', t => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
  git('init'); git('remote', 'add', 'origin', 'git@github.com:flowbi/app.git');
  const store = new ProviderAccountStore(join(root, 'store'));
  const routing = { defaults: { claude: 'current', codex: 'current' }, rules: [{ scope: 'organization' as const, target: 'github.com/flowbi', provider: 'codex' as const, accountId: 'current' }] };
  store.route(0, routing);
  assert.throws(() => store.route(0, routing), /another device/);
  assert.equal(store.repository(repo), 'github.com/flowbi/app');
  assert.equal(store.repository(root), undefined);
  git('remote', 'remove', 'origin');
  assert.throws(() => store.repository(repo), /origin/);
  for (const value of ['github.com/flowbi/extra', 'github.com.evil/../flowbi', 'https://user:secret@github.com/flowbi', 'github.com/flowbi?x=1']) assert.throws(() => providerAccountTarget(value, 'organization'));
});
