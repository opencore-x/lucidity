import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { npmMetadataOnly, ciChangedFiles, affectedPackages, workspaces } from './ci-scope.mjs';
import { releaseScope, requireResults } from './prerelease-policy.mjs';

const manifest = JSON.parse(readFileSync('npm/package.json', 'utf8'));
const json = JSON.stringify;
test('only the npm documentation publisher fields avoid runtime checks', () => {
  for (const change of [{description: 'Updated copy'}, {homepage: 'https://lucidity.build/'}, {keywords: ['tasks']}, {version: '0.10.2'}]) {
    assert.equal(npmMetadataOnly(json(manifest), json({...manifest, ...change})), true);
  }
  for (const change of [{bin: {lucidity: 'other.js'}}, {files: ['other']}, {engines: {node: '>=24'}},
    {dependencies: {example: '1'}}, {scripts: {postinstall: 'anything'}}, {publishConfig: {access: 'restricted'}},
    {type: 'commonjs'}, {name: 'other'}, {version: null}, {keywords: 'invalid'}, {unknown: true}]) {
    assert.equal(npmMetadataOnly(json(manifest), json({...manifest, description: 'Copy', ...change})), false, json(change));
  }
  for (const bad of ['null', '[]', 'false', 'broken']) assert.equal(npmMetadataOnly(json(manifest), bad), false);
  const {version, ...deleted} = manifest;
  assert.equal(npmMetadataOnly(json(manifest), json(deleted)), false);
});

test('real Git comparison preserves mixed changes and fails closed on missing evidence', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'lucidity-ci-metadata-'));
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  const run = (command, args, options) => execFileSync(command, args, {...options, cwd, stdio: ['ignore', 'pipe', 'pipe']});
  const commit = () => { git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const write = (value) => writeFileSync(join(cwd, 'npm/package.json'), json(value));
  try {
    git('init', '-q'); mkdirSync(join(cwd, 'npm')); write(manifest); const base = commit();
    write({...manifest, description: 'New copy'}); const metadata = commit();
    assert.deepEqual(ciChangedFiles(base, metadata, run), []);
    assert.deepEqual(affectedPackages(ciChangedFiles(base, metadata, run), workspaces()), []);
    const scope = releaseScope(ciChangedFiles(base, metadata, run));
    assert.equal(scope.verify, true); assert.equal(scope.api, false); assert.equal(scope.desktop, false);
    assert.throws(() => requireResults(scope, {plan: {result: 'success'}, verify: {result: 'failure'}}));
    mkdirSync(join(cwd, 'apps/mobile'), {recursive: true}); writeFileSync(join(cwd, 'apps/mobile/test.ts'), 'test');
    const mixed = commit();
    assert.deepEqual(ciChangedFiles(base, mixed, run), ['apps/mobile/test.ts']);
    assert.equal(releaseScope(ciChangedFiles(base, mixed, run)).keyboard, true);
    // A base branch update must not make an unsafe change disappear from a PR.
    git('checkout', '-q', '-b', 'new-base', base); write({...manifest, bin: {lucidity: 'other.js'}}); const newerBase = commit();
    git('checkout', '-q', '--detach', mixed); write({...manifest, bin: {lucidity: 'other.js'}}); const runtime = commit();
    assert.ok(ciChangedFiles(newerBase, runtime, run).includes('npm/package.json'));
    assert.ok(Object.values(releaseScope(ciChangedFiles(base, runtime, run))).every(Boolean));
    rmSync(join(cwd, 'npm/package.json')); const removed = commit();
    assert.ok(ciChangedFiles(base, removed, run).includes('npm/package.json'));
    assert.equal(ciChangedFiles('0'.repeat(40), runtime, run), null);
    assert.equal(ciChangedFiles('', runtime, run), null);
  } finally { rmSync(cwd, {recursive: true, force: true}); }
});
