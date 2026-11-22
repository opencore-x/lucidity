import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { referencesInText, installationReferences } from './installationReferences.js';
test('extracts only exact store slots without returning secrets or prefix collisions', () => {
  const root = '/tmp/user space/installations';
  assert.deepEqual(referencesInText(root, `token=secret "${root}/0.9.6-dev-abc/bin/codex" ${root}-other/0.9.6/bin`, 'process'),
    [{ path: `${root}/0.9.6-dev-abc`, reason: 'process' }]);
  assert.equal(referencesInText('C:\\Users\\a\\installations', JSON.stringify('C:\\Users\\a\\installations\\0.9.6\\bin'), 'config').length, 1);
});
test('captures configuration, loaded service and independent native children; inspection failure is fatal', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-refs-'))), root = join(home, 'installations');
  try {
    await mkdir(join(home, '.lucidity')); await mkdir(join(home, 'Library/LaunchAgents'), { recursive: true });
    await writeFile(join(home, '.lucidity/coding-mcp.json'), JSON.stringify({ token: 'secret', entry: `${root}/0.9.6-old/mcp.js` }));
    const calls: string[] = [];
    const execute = async (cmd: string) => { calls.push(cmd); return cmd === 'lsof' ? `p42\nn${root}/0.9.6-child/bin/codex\n`
      : cmd.includes('launchctl') ? `${root}/0.9.6-active/dist/index.js` : ''; };
    const refs = await installationReferences(root, { home, env: {}, platform: 'darwin', execute });
    assert.deepEqual([...new Set(refs.map(r => r.path))].sort(), ['active', 'child', 'old'].map(s => `${root}/0.9.6-${s}`));
    assert.ok(calls.includes('lsof')); assert.equal(JSON.stringify(refs).includes('secret'), false);
    await assert.rejects(installationReferences(root, { home, env: {}, platform: 'darwin', execute: async () => { throw new Error('denied'); } }), /denied/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('bootstrap rollback receipts retain both supervisor runtimes after the active configuration moves', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-bootstrap-refs-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, 'runtimes'), migration = join(home, 'bootstrap-upgrades', 'a'.repeat(64));
  await mkdir(migration, { recursive: true });
  await writeFile(join(migration, 'receipt.json'), JSON.stringify({ oldService: `<string>${root}/0.10.0/runtime/dist/updateService.js</string>`,
    nextService: `<string>${root}/0.11.0/runtime/dist/updateService.js</string>` }));
  const refs = await installationReferences(root, { home, env: {}, platform: 'linux', execute: async () => '' });
  assert.deepEqual(refs.map(value => [value.path, value.reason]), [
    [join(root, '0.10.0'), 'bootstrap rollback receipt'], [join(root, '0.11.0'), 'bootstrap rollback receipt'],
  ]);
});
