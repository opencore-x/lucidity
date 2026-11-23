import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile, chmod, mkdir, symlink, link, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertPrivateControlPath, preparePrivateControlDirectory } from './privateControlPath.js';
import { privateControlFixture as fixture } from './__fixtures__/privateControlDirectory.js';

const run = promisify(execFile);
const nativeTest = ['darwin', 'win32'].includes(process.platform) ? test : test.skip;
async function publicRead(path: string) {
  if (process.platform === 'win32') await run('icacls.exe', [path, '/grant', '*S-1-1-0:(R)'], { windowsHide: true });
  else await chmod(path, 0o644);
}

nativeTest('native provisioning creates and reopens an owner-private directory and inherited file', async t => {
  const f = await fixture(t);
  await preparePrivateControlDirectory(f.directory);
  await preparePrivateControlDirectory(f.directory);
  const path = join(f.directory, 'descriptor.json');
  await writeFile(path, '{}', { mode: 0o600 });
  await assertPrivateControlPath(path, false);
  if (process.platform !== 'win32') assert.equal((await stat(f.directory)).mode & 0o777, 0o700);
});

nativeTest('publicly readable secret files are rejected without changing permissions', async t => {
  const f = await fixture(t);
  await preparePrivateControlDirectory(f.directory);
  const path = join(f.directory, 'descriptor.json');
  await writeFile(path, '{}', { mode: 0o600 });
  await publicRead(path);
  await assert.rejects(assertPrivateControlPath(path, false));
  await assert.rejects(assertPrivateControlPath(path, false));
});

nativeTest('existing unsafe directories are never adopted or repaired implicitly', async t => {
  const f = await fixture(t);
  await mkdir(f.directory, { mode: 0o755 });
  if (process.platform === 'win32') await publicRead(f.directory);
  await assert.rejects(preparePrivateControlDirectory(f.directory));
  if (process.platform !== 'win32') assert.equal((await stat(f.directory)).mode & 0o777, 0o755);
});

nativeTest('links, linked ancestors, wrong path kinds and hard-linked secret files fail closed', async t => {
  const f = await fixture(t);
  const target = join(f.parent, 'target'); await mkdir(target, { mode: 0o700 });
  await symlink(target, f.directory, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(preparePrivateControlDirectory(f.directory));
  await rm(f.directory);
  await preparePrivateControlDirectory(f.directory);
  const path = join(f.directory, 'descriptor.json');
  await writeFile(path, '{}', { mode: 0o600 });
  await assert.rejects(assertPrivateControlPath(path, true));
  await link(path, join(f.directory, 'second-name'));
  await assert.rejects(assertPrivateControlPath(path, false));
  await assert.rejects(preparePrivateControlDirectory(join(f.parent, 'different-name')));
});

nativeTest('native extended or inherited ACLs cannot bypass the private boundary', async t => {
  const f = await fixture(t);
  await preparePrivateControlDirectory(f.directory);
  if (process.platform === 'win32') {
    await run('icacls.exe', [f.directory, '/inheritance:e'], { windowsHide: true });
    await assert.rejects(assertPrivateControlPath(f.directory, true));
  } else {
    const path = join(f.directory, 'descriptor.json');
    await writeFile(path, '{}', { mode: 0o600 });
    await run('/bin/chmod', ['+a', 'everyone allow read', path]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    await assert.rejects(assertPrivateControlPath(path, false), /ACL/);
  }
});

nativeTest('linked ancestors and dangling control links are rejected before creation', async t => {
  const f = await fixture(t);
  const alias = join(f.parent, 'alias');
  await symlink(f.parent, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(preparePrivateControlDirectory(join(alias, 'handover-control')));
  const absent = join(f.parent, 'absent');
  await symlink(absent, f.directory, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(preparePrivateControlDirectory(f.directory));
  await assert.rejects(stat(absent), { code: 'ENOENT' });
});

nativeTest('an unsafe parent is rejected before creating the private leaf', async t => {
  const f = await fixture(t);
  if (process.platform === 'win32') await publicRead(f.parent);
  else await chmod(f.parent, 0o777);
  await assert.rejects(preparePrivateControlDirectory(f.directory));
  await assert.rejects(stat(f.directory), { code: 'ENOENT' });
});
