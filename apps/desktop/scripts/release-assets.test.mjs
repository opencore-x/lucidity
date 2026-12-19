import test from 'node:test';
import { candidate, checkCatalog } from '../../../scripts/desktop-release/candidate.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assembleDesktopRelease, assembleWindowsTester, verifyInstaller } from './release-assets.mjs';
import { updateMetadataName } from './installer-config.mjs';

const hash = value => createHash('sha512').update(value).digest('base64');
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-release-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const inputs = [];
  for (const [platform, arch] of [['macos', 'arm64'], ['macos', 'x64'], ['windows', 'x64']]) {
    const dir = path.join(root, `${platform}-${arch}`);
    await mkdir(dir);
    inputs.push(dir);
    const os = platform === 'macos' ? 'darwin' : 'win32';
    const binaries = (platform === 'macos' ? ['zip', 'dmg'] : ['exe']).map(ext => `Lucidity-Code-1.2.3-${os}-${arch}.${ext}`);
    const files = [];
    const updateFiles = [];
    for (const name of binaries) {
      const contents = Buffer.from(`synthetic ${name}`);
      await writeFile(path.join(dir, name), contents);
      files.push({ path: name, sha512: hash(contents) });
      updateFiles.push({ url: name, sha512: hash(contents), size: contents.length });
      await writeFile(path.join(dir, name + '.blockmap'), 'blockmap');
      files.push({ path: name + '.blockmap', sha512: hash('blockmap') });
    }
    const metadata = JSON.stringify({ version: '1.2.3', files: updateFiles, path: binaries[0], sha512: updateFiles[0].sha512 });
    const metadataName = updateMetadataName(os, arch);
    await writeFile(path.join(dir, metadataName), metadata);
    files.push({ path: metadataName, sha512: hash(metadata) });
    const artifact = { daemonSetupSha256: 'c'.repeat(64), releaseId: `${platform}-${arch}-1.2.3-${'a'.repeat(20)}-setup-${'c'.repeat(20)}`, platform, arch, version: '1.2.3',
      electronVersion: '42.5.0', commit: 'b'.repeat(40), tree: 'a'.repeat(40), protocols: [1], signing: 'distribution', files };
    await writeFile(path.join(dir, 'artifact.json'), JSON.stringify(artifact));
    // Build directories/secrets must never be recursively copied to public assets.
    await writeFile(path.join(dir, '.env'), 'PRIVATE_TEST_VALUE');
  }
  return { root, inputs, output: path.join(root, 'public') };
}
async function changeReceipt(dir, edit) {
  const file = path.join(dir, 'artifact.json');
  const receipt = JSON.parse(await readFile(file, 'utf8'));
  edit(receipt);
  await writeFile(file, JSON.stringify(receipt));
}
async function changeMetadata(dir, edit) {
  const file = (await readdir(dir)).find(name => name.endsWith('.yml'));
  const metadata = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  edit(metadata);
  const text = JSON.stringify(metadata);
  await writeFile(path.join(dir, file), text);
  await changeReceipt(dir, receipt => { receipt.files.find(entry => entry.path === file).sha512 = hash(text); });
}

test('assembles all native targets, immutable download links and verified checksums without private files', async t => {
  const f = await fixture(t);
  const manifest = await assembleDesktopRelease(f.inputs, f.output);
  assert.equal(manifest.tag, 'desktop-v1.2.3');
  assert.equal(manifest.assets.length, 13);
  assert.equal(manifest.downloads.length, 3);
  assert.ok(manifest.downloads.every(item => item.url.includes('/releases/download/desktop-v1.2.3/')));
  assert.deepEqual(JSON.parse(await readFile(path.join(f.output, 'downloads.json'), 'utf8')), manifest);
  assert.equal((await readFile(path.join(f.output, 'SHA512SUMS'), 'utf8')).trim().split('\n').length, 13);
  assert.deepEqual((await readdir(f.output)).sort(), [...manifest.assets.map(file => file.name), 'downloads.json', 'SHA512SUMS'].sort());
  await assert.rejects(assembleDesktopRelease(f.inputs, f.output), { code: 'EEXIST' });
  assert.equal((await readdir(f.output)).length, 15);
});

test('rejects missing/duplicate platforms, unsigned packages and mixed source candidates', async t => {
  const f = await fixture(t);
  await assert.rejects(assembleDesktopRelease(f.inputs.slice(0, 2), f.output), /requires exactly/);
  await assert.rejects(assembleDesktopRelease([f.inputs[0], f.inputs[0], f.inputs[2]], f.output), /requires exactly/);
  await changeReceipt(f.inputs[2], receipt => { receipt.signing = 'test-only'; });
  await assert.rejects(assembleDesktopRelease(f.inputs, f.output), /Unsigned test/);
  await verifyInstaller(f.inputs[2], { allowUnsignedTest: true });
  await changeReceipt(f.inputs[2], receipt => { receipt.signing = 'distribution'; receipt.commit = 'c'.repeat(40); });
  await assert.rejects(assembleDesktopRelease(f.inputs, f.output), /disagree on commit/);
  await assert.rejects(readFile(path.join(f.output, 'downloads.json')), { code: 'ENOENT' });
});

test('explicit Mac-only assembly requires both signed Mac architectures from the same source', async t => {
  const f = await fixture(t);
  const [arm, intel, windows] = f.inputs;
  const options = { macOnly: true };
  for (const inputs of [[arm], [arm, arm], [arm, windows], f.inputs]) {
    await assert.rejects(assembleDesktopRelease(inputs, f.output, options), /Mac-only release requires exactly/);
  }
  await changeReceipt(intel, receipt => { receipt.signing = 'test-only'; });
  await assert.rejects(assembleDesktopRelease([arm, intel], f.output, options), /Unsigned test/);
  await changeReceipt(intel, receipt => { receipt.signing = 'distribution'; receipt.commit = 'c'.repeat(40); });
  await assert.rejects(assembleDesktopRelease([arm, intel], f.output, options), /disagree on commit/);
  await changeReceipt(intel, receipt => { receipt.commit = 'b'.repeat(40); });
  const manifest = await assembleDesktopRelease([intel, arm], f.output, options);
  assert.equal(manifest.tag, 'desktop-v1.2.3');
  assert.deepEqual(manifest.downloads.map(item => item.arch), ['arm64', 'x64']);
  assert.ok(manifest.downloads.every(item => item.platform === 'macos'));
  assert.equal(manifest.assets.length, 10);
  assert.deepEqual((await readdir(f.output)).sort(), [...manifest.assets.map(file => file.name), 'downloads.json', 'SHA512SUMS'].sort());
});

test('rejects damaged binaries, links, missing blockmaps and unexpected files even with matching receipts', async t => {
  const f = await fixture(t);
  const dir = f.inputs[0];
  const name = (await readdir(dir)).find(file => file.endsWith('.zip'));
  const original = await readFile(path.join(dir, name));
  await writeFile(path.join(dir, name), 'corrupted');
  await assert.rejects(verifyInstaller(dir), /checksum mismatch/);
  await rm(path.join(dir, name));
  await symlink(path.join(dir, '.env'), path.join(dir, name));
  await assert.rejects(verifyInstaller(dir), /Invalid or oversized/);
  await rm(path.join(dir, name));
  await writeFile(path.join(dir, name), original);
  await changeReceipt(dir, receipt => { receipt.files[0].path = '../private-source.zip'; });
  await assert.rejects(verifyInstaller(dir), /exactly its binaries/);
  await changeReceipt(dir, receipt => { receipt.files[0].path = name; receipt.files.pop(); });
  await assert.rejects(verifyInstaller(dir), /exactly its binaries/);
});

test('validates updater metadata independently of the artifact receipt', async t => {
  const f = await fixture(t);
  for (const edit of [
    value => { value.version = '9.9.9'; },
    value => { value.files[0].url = 'https://another.example/installer.zip'; },
    value => { value.files[0].sha512 = hash('wrong'); },
    value => { value.files[0].size++; },
    value => { value.path = '../installer.zip'; },
    value => { value.sha512 = hash('wrong'); },
    value => { value.packages = { x64: { path: 'unexpected.7z' } }; },
  ]) {
    const metadataName = (await readdir(f.inputs[0])).find(name => name.endsWith('.yml'));
    const original = await readFile(path.join(f.inputs[0], metadataName), 'utf8');
    await changeMetadata(f.inputs[0], edit);
    await assert.rejects(verifyInstaller(f.inputs[0]), /Updater/);
    await writeFile(path.join(f.inputs[0], metadataName), original);
    await changeReceipt(f.inputs[0], receipt => { receipt.files.find(file => file.path === metadataName).sha512 = hash(original); });
  }
});


test('tester assembly isolates public assets and cannot enter the stable assembler', async t => {
  const f = await fixture(t);
  const dir = f.inputs[2];
  await assert.rejects(assembleWindowsTester(dir, f.output), /explicitly enrolled/);
  const artifact = JSON.parse(await readFile(path.join(dir, 'artifact.json'), 'utf8'));
  for (const file of artifact.files) {
    let contents = await readFile(path.join(dir, file.path));
    const next = file.path.replace('Lucidity-Code-1.2.3-win32-', 'Lucidity-Build-1.2.3-windows-').replace('stable-', 'tester-');
    if (file.path.endsWith('.yml')) contents = Buffer.from(contents.toString().replaceAll('Lucidity-Code-1.2.3-win32-', 'Lucidity-Build-1.2.3-windows-'));
    await writeFile(path.join(dir, next), contents);
    file.path = next; file.sha512 = hash(contents);
  }
  artifact.channel = 'windows-tester'; artifact.signing = 'test-only';
  await writeFile(path.join(dir, 'artifact.json'), JSON.stringify(artifact));
  await assert.rejects(assembleDesktopRelease(f.inputs, f.output), /Tester artifacts/);
  const manifest = await assembleWindowsTester(dir, f.output);
  const windows = await candidate({ ...manifest, windows: true, directory: f.output, receipts: [path.join(dir, 'artifact.json')] });
  assert.equal(windows.files.length, 5);
  assert.equal(windows.tag, 'windows-tester');
  assert.equal(manifest.tag, 'windows-tester');
  assert.equal(manifest.prerelease, true);
  assert.equal(manifest.url, 'https://github.com/opencore-x/lucidity-releases/releases/download/windows-tester/Lucidity-Build-1.2.3-windows-x64.exe');
  assert.equal(manifest.assets.length, 3);
  assert.equal((await readdir(f.output)).length, 5);
  assert.ok(manifest.assets.every(f => !f.name.startsWith('stable-')));
  await assert.rejects(assembleWindowsTester(dir, f.output), { code: 'EEXIST' });
  await changeReceipt(dir, r => { r.signing = 'distribution'; });
  await assert.rejects(verifyInstaller(dir, { allowUnsignedTest: true }), /Tester artifacts/);
});


test('installer identity binds the optional daemon setup payload digest', async t => {
  const f = await fixture(t);
  await changeReceipt(f.inputs[0], receipt => { receipt.daemonSetupSha256 = 'd'.repeat(64); });
  await assert.rejects(verifyInstaller(f.inputs[0]), /release identity/);
  await changeReceipt(f.inputs[0], receipt => { receipt.releaseId = receipt.releaseId.replace(/-setup-.*$/, '-setup-' + 'd'.repeat(20)); });
  assert.equal((await verifyInstaller(f.inputs[0])).artifact.daemonSetupSha256, 'd'.repeat(64));
  await changeReceipt(f.inputs[0], receipt => { receipt.daemonSetupSha256 = 'e'.repeat(64); });
  await assert.rejects(verifyInstaller(f.inputs[0]), /release identity/);
});

test('stable and tester releases refuse installers without the computer agent', async t => {
  const f = await fixture(t);
  await changeReceipt(f.inputs[0], receipt => { delete receipt.daemonSetupSha256; receipt.releaseId = receipt.releaseId.replace(/-setup-.*$/, ''); });
  await verifyInstaller(f.inputs[0]);
  await assert.rejects(assembleDesktopRelease(f.inputs, f.output), /does not include the computer agent/);
  await assert.rejects(assembleDesktopRelease(f.inputs.slice(0, 2), f.output, { macOnly: true }), /does not include the computer agent/);
});

test('publication binds assembled Mac files to original receipts, source and live setup IDs', async t => {
  const f = await fixture(t);
  const inputs = f.inputs.slice(0, 2);
  const manifest = await assembleDesktopRelease(inputs, f.output, { macOnly: true });
  const options = { ...manifest, directory: f.output, receipts: inputs.map(dir => path.join(dir, 'artifact.json')) };
  const { clients, files } = await candidate(options);
  assert.equal(files.length, 12);
  const catalog = {
    schema: 2, withdrawnVersions: [], distributionPaused: false,
    clients: clients.map(c => ({ id: c.releaseId, supported: true, platform: 'macos',
      appVersion: c.version, recommendedDaemon: '1.0.0', protocols: c.protocols })),
    daemons: [{ artifact: { version: '1.0.0', runtimeArchives: { 'darwin-arm64': {}, 'darwin-x64': {} } } }],
  };
  checkCatalog(catalog, clients, '1.0.0');
  for (const patch of [{ clients: [] }, { distributionPaused: true }, { withdrawnVersions: ['1.0.0'] }, { daemons: [] }])
    assert.throws(() => checkCatalog({ ...catalog, ...patch }, clients, '1.0.0'));
  await assert.rejects(candidate({ ...options, commit: 'd'.repeat(40) }), /Wrong commit/);
  await writeFile(path.join(f.output, '.env'), 'synthetic');
  await assert.rejects(candidate(options), /Unexpected files/);
  await rm(path.join(f.output, '.env'));
  await writeFile(path.join(f.output, 'downloads.json'), JSON.stringify({ ...manifest, downloads: [] }));
  await assert.rejects(candidate(options), /manifest differs/);
  await writeFile(files.find(file => file.name.endsWith('.zip')).path, 'bad');
  await assert.rejects(candidate(options), /checksum mismatch/);
});
