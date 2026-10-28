import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { lockNpmPackage } from './lock-npm.mjs';

test('published lock supports vendored links and clean script-free npm ci', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-lock-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'package'), vendor = join(directory, 'vendor/shared');
  mkdirSync(vendor, { recursive: true });
  const scripts = { install: 'node -e "process.exit(42)"' };
  writeFileSync(join(vendor, 'package.json'), JSON.stringify({ name: '@lucidity/shared', version: '1.0.0', scripts }));
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'lock-fixture', version: '1.0.0', scripts, files: ['vendor', 'npm-shrinkwrap.json'],
    dependencies: { '@lucidity/shared': 'file:vendor/shared' } }));
  const npm = process.env.TEST_NPM_CLI ?? process.env.npm_execpath;
  assert.ok(npm?.endsWith('npm-cli.js'), 'Set TEST_NPM_CLI to the npm executable entry');
  const lock = lockNpmPackage(directory, npm, root);
  assert.equal(lock.packages['node_modules/@lucidity/shared'].link, true);
  assert.equal(existsSync(join(directory, 'node_modules')), false);
  const [packed] = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--dry-run', '--json', '--ignore-scripts', `--cache=${join(root, 'cache')}`],
    { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }));
  assert.ok(packed.files.some((file) => file.path === 'npm-shrinkwrap.json'));
  assert.throws(() => lockNpmPackage(directory, npm, root), /fresh staging/);
  execFileSync(process.execPath, [npm, 'ci', '--ignore-scripts', '--install-links=false', '--no-audit', '--no-fund', `--cache=${join(root, 'cache')}`],
    { cwd: directory, stdio: 'pipe', timeout: 30_000 });
  assert.ok(existsSync(join(directory, 'node_modules/@lucidity/shared/package.json')));
});
