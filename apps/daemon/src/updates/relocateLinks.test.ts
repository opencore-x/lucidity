import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readlink, rm, symlink, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, toNamespacedPath } from 'node:path';
import { relocateRuntimeLinks } from './relocateLinks.js';
import { inside, inspectTree } from './installationStore.js';

async function fixture(run: (root: string, source: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-relocate-')));
  const source = join(root, 'staging');
  try {
    await mkdir(join(source, 'vendor'), { recursive: true });
    await writeFile(join(source, 'vendor/index.js'), 'preserved');
    await run(root, source);
  } finally { await rm(root, { recursive: true, force: true }); }
}
const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';

test('absolute internal vendor links survive both publication renames', () => fixture(async (root, source) => {
  await symlink(join(source, 'vendor'), join(source, 'dependency'), directoryLink);
  const destination = join(root, 'installed', 'runtime');
  await relocateRuntimeLinks(source, destination);
  await mkdir(join(root, 'slot'));
  await rename(source, join(root, 'slot/runtime'));
  await rename(join(root, 'slot'), join(root, 'installed'));
  assert.equal(await readFile(join(destination, 'dependency/index.js'), 'utf8'), 'preserved');
  await inspectTree(join(root, 'installed'));
  assert.ok(inside(destination, toNamespacedPath(join(destination, 'vendor'))));
  assert.equal(inside(destination, toNamespacedPath(root)), false);
}));

test('escaping junctions are rejected before any link is changed', () => fixture(async (root, source) => {
  await symlink(join(source, 'vendor'), join(source, 'internal'), directoryLink);
  await symlink(root, join(source, 'external'), directoryLink);
  const original = await readlink(join(source, 'internal'));
  await assert.rejects(relocateRuntimeLinks(source, join(root, 'installed')), /escapes slot/);
  assert.equal(await readlink(join(source, 'internal')), original);
}));

test('relative npm bin links remain relative', { skip: process.platform === 'win32' }, () => fixture(async (root, source) => {
  await symlink('vendor/index.js', join(source, 'bin'));
  const destination = join(root, 'installed');
  await relocateRuntimeLinks(source, destination);
  await rename(source, destination);
  assert.equal(await readlink(join(destination, 'bin')), 'vendor/index.js');
  assert.equal(await readFile(join(destination, 'bin'), 'utf8'), 'preserved');
}));
