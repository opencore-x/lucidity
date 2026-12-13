import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync, utimesSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../install-release.sh', import.meta.url));
const revision = 'a'.repeat(40);
const hash = value => createHash('sha256').update(value).digest('hex');
function fixture(t, sourceRevision = revision) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'api-install-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stage = join(root, 'package');
  mkdirSync(join(stage, 'infra/api'), { recursive: true });
  mkdirSync(join(root, 'incoming'));
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/sha256sum'), '#!/bin/sh\nexec shasum -a 256 "$@"\n', { mode: 0o755 });
  const files = {
    SOURCE_REVISION: `${sourceRevision}\n`,
    'infra/api/deploy.sh': '#!/bin/sh\nprintf "%s\\n" "$1" >> "$LUCIDITY_API_ROOT/deployed"\n',
  };
  for (const [path, content] of Object.entries(files)) writeFileSync(join(stage, path), content);
  writeFileSync(join(stage, 'SHA256SUMS'), Object.entries(files).map(([path, content]) => `${hash(content)}  ${path}\n`).join(''));
  const archive = join(root, 'incoming', `${revision}-1-1.tar.gz`);
  const pack = () => {
    assert.equal(spawnSync('tar', ['-czf', archive, '-C', stage, '.']).status, 0);
    return hash(readFileSync(archive));
  };
  const run = digest => spawnSync('bash', [script, revision, digest, '1-1'], {
    env: { ...process.env, LUCIDITY_API_ROOT: root, PATH: `${join(root, 'bin')}:${process.env.PATH}` }, encoding: 'utf8',
  });
  return { root, stage, archive, pack, run };
}

test('verified upload installs and retries without overwriting an existing release', t => {
  const f = fixture(t);
  const result = f.run(f.pack());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(f.archive), false);
  const release = join(f.root, 'releases', revision);
  assert.equal(readFileSync(join(f.root, 'deployed'), 'utf8'), `${release}\n`);
  writeFileSync(join(release, 'retained-marker'), 'keep');
  assert.equal(f.run(f.pack()).status, 0);
  assert.equal(readFileSync(join(release, 'retained-marker'), 'utf8'), 'keep');
});

test('corrupt upload cannot reach deployment', t => {
  const f = fixture(t);
  f.pack();
  assert.notEqual(f.run('0'.repeat(64)).status, 0);
  assert.equal(existsSync(join(f.root, 'deployed')), false);
});

test('wrong source revision and tampered package contents cannot reach deployment', t => {
  const wrong = fixture(t, 'b'.repeat(40));
  assert.notEqual(wrong.run(wrong.pack()).status, 0);
  assert.equal(existsSync(join(wrong.root, 'deployed')), false);
  const tampered = fixture(t);
  writeFileSync(join(tampered.stage, 'infra/api/deploy.sh'), 'exit 0');
  assert.notEqual(tampered.run(tampered.pack()).status, 0);
  assert.equal(existsSync(join(tampered.root, 'deployed')), false);
});

test('installing prunes old releases but keeps the serving one and two for rollback', t => {
  const f = fixture(t);
  const releases = join(f.root, 'releases');
  const old = ['1', '2', '3', '4', '5'].map(c => join(releases, c.repeat(40)));
  old.forEach((dir, i) => {
    mkdirSync(dir, { recursive: true });
    const when = new Date(Date.UTC(2026, 0, 1 + i));
    utimesSync(dir, when, when);
  });
  writeFileSync(join(f.root, 'compose.env'), `API_RELEASE_DIR=${old[0]}\nAPI_ENTRY_POINT=apps/api/dist/index.js\n`);
  const stale = join(releases, '.incoming-stale');
  const fresh = join(releases, '.incoming-fresh');
  mkdirSync(stale);
  mkdirSync(fresh);
  utimesSync(stale, new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 2 * 3600e3));
  const result = f.run(f.pack());
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(old.map(existsSync), [true, false, false, true, true]);
  assert.equal(existsSync(join(releases, revision)), true);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(fresh), true);
});
