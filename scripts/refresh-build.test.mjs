import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runtimeLibraries } from './npm-runtime-files.mjs';
import { firstErrorLine, workspaceBuild } from './refresh-build.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('the build runs under the pnpm that started the command, else the one on PATH', () => {
  assert.deepEqual(workspaceBuild({ npm_execpath: '/pnpm/bin/pnpm.cjs' }, '/node'),
    { command: '/node', argv: ['/pnpm/bin/pnpm.cjs', '--filter', '@lucidity/daemon...', 'build'] });
  assert.deepEqual(workspaceBuild({ npm_execpath: '/usr/local/bin/pnpm' }, '/node'),
    { command: '/usr/local/bin/pnpm', argv: ['--filter', '@lucidity/daemon...', 'build'] });
  assert.deepEqual(workspaceBuild({ npm_execpath: '/npm/bin/npm-cli.js' }, '/node'),
    { command: 'pnpm', argv: ['--filter', '@lucidity/daemon...', 'build'] });
  assert.deepEqual(workspaceBuild({}, '/node'), { command: 'pnpm', argv: ['--filter', '@lucidity/daemon...', 'build'] });
});

test('building the daemon and its dependencies covers every library the archive bundles', () => {
  const packages = new Map();
  for (const directory of ['apps/daemon', ...readdirSync(join(root, 'packages')).map(name => `packages/${name}`)]) {
    const file = join(root, directory, 'package.json');
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    packages.set(manifest.name, { directory, dependencies: Object.keys(manifest.dependencies ?? {}).filter(name => manifest.dependencies[name].startsWith('workspace:')) });
  }
  const built = new Set(), pending = ['@lucidity/daemon'];
  while (pending.length) {
    const name = pending.pop();
    if (built.has(name)) continue;
    built.add(name);
    pending.push(...(packages.get(name)?.dependencies ?? []));
  }
  const built_directories = new Set([...built].map(name => packages.get(name)?.directory));
  for (const library of runtimeLibraries)
    assert.ok(built_directories.has(`packages/${library}`), `packages/${library} is bundled but not built by "pnpm --filter @lucidity/daemon... build"; add it as a daemon dependency or extend scripts/refresh-build.mjs`);
});

test('the error line is the first one that reads as an error, whichever tool printed it', () => {
  assert.equal(firstErrorLine('> lucidity@0.1.0 pack:npm\n\nfile:///x/pack-npm.mjs:46\n  throw new Error(moved);\n\nError: Source changed during packaging (a.ts was created); rebuild before distributing\n    at file:///x'),
    'Error: Source changed during packaging (a.ts was created); rebuild before distributing');
  assert.equal(firstErrorLine('apps/daemon build$ tsc\nsrc/a.ts(4,5): error TS2322: Type string is not assignable.\nsrc/b.ts(1,1): error TS2304: Cannot find name.'),
    'src/a.ts(4,5): error TS2322: Type string is not assignable.');
  assert.equal(firstErrorLine('npm error code E404\nnpm error 404 Not Found'), 'npm error code E404');
  assert.equal(firstErrorLine('TypeError: x is not a function'), 'TypeError: x is not a function');
  assert.equal(firstErrorLine('all good\nDone'), undefined);
});
