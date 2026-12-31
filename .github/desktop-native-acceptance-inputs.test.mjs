import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyAcceptanceInstaller } from '../scripts/desktop-release/native-acceptance-inputs.mjs';

test('native installer bytes must match the receipt for the exact architecture', async t => {
  const assets = await mkdtemp(join(tmpdir(), 'native-acceptance-inputs-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const checked = { clients: [], files: [] };
  for (const [platform, arch, ext] of [
    ['macos', 'arm64', 'dmg'], ['macos', 'x64', 'dmg'], ['windows', 'x64', 'exe'],
  ]) {
    const label = `${platform}-${arch}`;
    const path = `${label}.${ext}`;
    const sha512 = createHash('sha512').update(label).digest('base64');
    const client = { platform, arch, files: [{ path, sha512 }] };
    checked.clients.push(client);
    checked.files.push({ name: path, size: Buffer.byteLength(label) });
    await writeFile(join(assets, path), label);
  }
  const fixture = { assets, checked };
  for (const client of checked.clients) {
    const target = `${client.platform}-${client.arch}`;
    assert.deepEqual(await verifyAcceptanceInstaller(fixture, target), {
      path: join(assets, client.files[0].path), installer: client.files[0], client,
    });
  }
  await assert.rejects(verifyAcceptanceInstaller(fixture, 'darwin-arm64'), /Unknown native acceptance target/);
  const [arm, intel, windows] = checked.clients;
  await writeFile(join(assets, arm.files[0].path), 'macos-x64  ');
  await assert.rejects(verifyAcceptanceInstaller(fixture, 'macos-arm64'), /bytes differ/);
  await rename(join(assets, intel.files[0].path), join(assets, arm.files[0].path));
  await assert.rejects(verifyAcceptanceInstaller(fixture, 'macos-x64'), { code: 'ENOENT' });
  windows.files.push({ ...windows.files[0] });
  await assert.rejects(verifyAcceptanceInstaller(fixture, 'windows-x64'), /Expected one staged native installer/);
  windows.files.pop();
  windows.files[0].path = '../tester.exe';
  await assert.rejects(verifyAcceptanceInstaller(fixture, 'windows-x64'), /Unsafe native installer filename/);
});
