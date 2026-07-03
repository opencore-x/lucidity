import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneRepo, isAllowedGitUrl, repoNameFromUrl } from './cloneRepo.js';

const UUID = '00000000-0000-7000-8000-000000000000';

test('isAllowedGitUrl: accepts remote schemes + scp-style, rejects paths/flags/file', () => {
  assert.ok(isAllowedGitUrl('https://github.com/o/r.git'));
  assert.ok(isAllowedGitUrl('ssh://git@github.com/o/r.git'));
  assert.ok(isAllowedGitUrl('git@github.com:o/r.git'));
  assert.ok(!isAllowedGitUrl('/Users/me/secret'), 'local path rejected');
  assert.ok(!isAllowedGitUrl('file:///Users/me/secret'), 'file:// rejected');
  assert.ok(!isAllowedGitUrl('--upload-pack=evil'), 'flag rejected');
  assert.ok(!isAllowedGitUrl('../../etc'), 'relative path rejected');
});

test('repoNameFromUrl: last segment, .git stripped, sanitized', () => {
  assert.equal(repoNameFromUrl('https://github.com/opencore-x/lucidity.git'), 'lucidity');
  assert.equal(repoNameFromUrl('git@github.com:opencore-x/lucidity.git'), 'lucidity');
  assert.equal(repoNameFromUrl('https://x.com/a/b/my repo'), 'my-repo');
});

function sends(): { send: (o: unknown) => void; out: any[] } {
  const out: any[] = [];
  return { out, send: (o) => out.push(o) };
}

test('cloneRepo: no workspaceRoot → clear error, no git run', async () => {
  const { send, out } = sends();
  await cloneRepo({ id: UUID, url: 'https://github.com/o/r.git' }, { send });
  assert.equal(out.at(-1)?.type, 'error');
  assert.match(out.at(-1).message, /workspaceRoot/);
});

test('cloneRepo: rejects a non-URL before touching git', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ws-'));
  try {
    const { send, out } = sends();
    await cloneRepo({ id: UUID, url: '/etc/passwd' }, { workspaceRoot: ws, send });
    assert.equal(out.at(-1)?.type, 'error');
    assert.match(out.at(-1).message, /git URL/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test('cloneRepo: refuses when the destination already exists', async () => {
  const ws = mkdtempSync(join(tmpdir(), 'ws-'));
  try {
    mkdirSync(join(ws, 'r')); // collides with derived name
    const { send, out } = sends();
    await cloneRepo({ id: UUID, url: 'https://github.com/o/r.git' }, { workspaceRoot: ws, send });
    assert.equal(out.at(-1)?.type, 'error');
    assert.match(out.at(-1).message, /already exists/);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});
