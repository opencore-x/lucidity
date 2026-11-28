import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DaemonConfig } from '../config.js';
import { addRepositories, scanRepositoryFolders } from './addRepositories.js';

test('explicit repository grants work across locations, retain IDs and preserve unrelated config', async t => {
  const root = mkdtempSync(join(tmpdir(), 'repo-grants-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'config.json');
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid', repos: [], repoRoots: [] } as unknown as DaemonConfig;
  writeFileSync(file, JSON.stringify({ ...config, unrelated: { preserved: true } }));
  const paths = ['one/app', 'two/app'].map(name => { const dir = join(root, name); mkdirSync(dir, { recursive: true }); execFileSync('git', ['init', '--quiet', dir]); return dir; });
  const added = await addRepositories(config, file, { paths });
  assert.equal(added.length, 2); assert.notEqual(added[0]!.id, added[1]!.id);
  assert.deepEqual(await addRepositories(config, file, { paths }), added);
  assert.equal(config.repos.length, 2);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).unrelated, { preserved: true });
  const legacy = join(root, 'legacy'); mkdirSync(legacy);
  const discovered = join(legacy, 'checkout'); execFileSync('git', ['init', '--quiet', discovered]);
  config.repoRoots = [legacy];
  writeFileSync(file, JSON.stringify({ ...config, unrelated: { preserved: true } }));
  assert.equal((await addRepositories(config, file, { paths: [discovered] }))[0]!.id, 'legacy/checkout', 'existing discovery IDs must not change');
  assert.equal(config.repos.length, 2, 'discovered repositories do not need duplicate explicit grants');
  const before = readFileSync(file, 'utf8');
  await assert.rejects(() => addRepositories(config, file, { paths: [paths[0]!, root] }), /not a Git checkout/);
  assert.equal(readFileSync(file, 'utf8'), before);
  mkdirSync(join(paths[0]!, 'src'));
  await assert.rejects(() => addRepositories(config, file, { paths: [join(paths[0]!, 'src')] }), /repository root/);
  if (process.platform !== 'win32') {
    const alias = join(root, 'alias'); symlinkSync(paths[0]!, alias);
    assert.equal((await addRepositories(config, file, { paths: [alias] }))[0]!.id, added[0]!.id);
  }
  await assert.rejects(() => addRepositories(config, file, { paths: ['relative'] }), /absolute/);
  writeFileSync(file, JSON.stringify({ ...config, apiKey: 'different' }));
  await assert.rejects(() => addRepositories(config, file, { paths }), /configuration changed/);
});

test('folder scans add nested Git repositories once and stay inside selected folders', async t => {
  const root = mkdtempSync(join(tmpdir(), 'repo-scan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'config.json');
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid', repos: [], repoRoots: [] } as unknown as DaemonConfig;
  writeFileSync(file, JSON.stringify({ ...config, unrelated: { preserved: true } }));
  const projects = join(root, 'projects');
  const expected = ['projects/org/subgroup/app', 'projects/other/app', 'projects/other/app/vendor/nested'];
  for (const name of [...expected, 'external/app']) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '--quiet', dir]);
  }
  const empty = join(root, 'empty'); mkdirSync(empty);
  const alias = join(projects, 'external');
  symlinkSync(join(root, 'external'), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const existing = await addRepositories(config, file, { paths: [join(root, expected[0]!)] });
  const result = await scanRepositoryFolders(config, file, { paths: [projects, join(root, expected[1]!)] });
  assert.deepEqual(result.map(repo => repo.path).sort(), expected.map(name => realpathSync(join(root, name))).sort());
  assert.ok(result.some(repo => repo.id === existing[0]?.id));
  assert.equal(config.repos.length, expected.length);
  assert.deepEqual(await scanRepositoryFolders(config, file, { paths: [empty] }), []);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).unrelated, { preserved: true });
});
