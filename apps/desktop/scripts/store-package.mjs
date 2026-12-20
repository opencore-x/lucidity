import { windowsProduct } from './installer-config.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, Platform, Arch } from 'electron-builder';
import sharp from 'sharp';
import { storePackageConfig, validateStoreIdentity } from './store-package-config.mjs';
import { verifyInstallerContents } from './installer-archive.mjs';

if (process.platform !== 'win32') throw Error('Build Store candidates on Windows');
const [inputPath, identityPath, outputPath, ...extra] = process.argv.slice(2);
assert.ok(inputPath && identityPath && outputPath && extra.length === 0,
  'Usage: package:store UNPACKED_WINDOWS_CANDIDATE IDENTITY_JSON NEW_OUTPUT_DIRECTORY');
const input = await fs.realpath(inputPath), output = path.resolve(outputPath);
const relativeOutput = path.relative(input, output);
assert.ok(relativeOutput === '..' || relativeOutput.startsWith(`..${path.sep}`) || path.isAbsolute(relativeOutput),
  'Output must be outside the input candidate');
const identity = validateStoreIdentity(JSON.parse(await fs.readFile(identityPath, 'utf8')));
const require = createRequire(import.meta.url);
const { readAsar } = createRequire(require.resolve('electron-builder'))('app-builder-lib/out/asar/asar.js');
const archive = await readAsar(path.join(input, 'resources/app.asar'));
await verifyInstallerContents(archive.header, file => archive.readFile(file.split('/').join(path.sep)));
const source = JSON.parse((await archive.readFile('build.json')).toString());
const manifest = JSON.parse((await archive.readFile('package.json')).toString());
assert.equal(source.platform, 'windows');
assert.ok(['x64', 'arm64'].includes(source.arch));
assert.equal(source.version, manifest.version);
assert.match(source.commit, /^[a-f0-9]{40}$/);
assert.match(source.tree, /^[a-f0-9]{40}$/);
assert.equal(manifest.name, 'lucidity-code', 'Tester installations need a separate Store migration design');
await fs.access(path.join(input, `${windowsProduct}.exe`));

async function inventory(directory, prefix = '') {
  const files = [];
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name, file = path.join(directory, entry.name);
    assert.ok(!entry.isSymbolicLink(), `Linked candidate file: ${name}`);
    if (entry.isDirectory()) files.push(...await inventory(file, `${name}/`));
    else {
      assert.ok(entry.isFile(), `Unsupported candidate entry: ${name}`);
      const bytes = await fs.readFile(file);
      files.push({ path: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  return files;
}
const before = await inventory(input);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(output); // Never overwrite an earlier candidate.
const stage = await fs.mkdtemp(path.join(output, '.store-'));
try {
  const application = path.join(stage, 'application'), resources = path.join(stage, 'resources');
  await fs.mkdir(application);
  await fs.mkdir(path.join(resources, 'appx'), { recursive: true });
  await fs.writeFile(path.join(application, 'package.json'), JSON.stringify({
    name: 'lucidity-code', productName: windowsProduct, version: identity.packageVersion.split('.').slice(0, 3).join('.'),
    description: manifest.description ?? 'Lucidity desktop workbench', author: 'OpenCore', main: 'unused.cjs',
  }));
  // Explicit assets prevent electron-builder from shipping its sample Store tiles.
  const icon = await archive.readFile(path.join('assets', 'icon.png'));
  for (const [name, width, height] of [['StoreLogo', 50, 50], ['Square44x44Logo', 44, 44],
    ['Square150x150Logo', 150, 150], ['Wide310x150Logo', 310, 150]])
    await sharp(icon).resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toFile(path.join(resources, 'appx', `${name}.png`));
  const config = storePackageConfig({ identity, application, resources, output, electronVersion: source.electronVersion });
  let packageManifest;
  const artifacts = await build({ projectDir: fileURLToPath(new URL('../', import.meta.url)),
    prepackaged: input, config: { ...config, appxManifestCreated: async file => {
      packageManifest = await fs.readFile(file, 'utf8');
      await fs.writeFile(path.join(output, 'AppxManifest.xml'), packageManifest, { flag: 'wx' });
    } }, targets: Platform.WINDOWS.createTarget(['appx'], source.arch === 'x64' ? Arch.x64 : Arch.arm64), publish: 'never' });
  assert.ok(packageManifest, 'Builder did not expose the package manifest');
  assert.ok(packageManifest.includes(`Version="${identity.packageVersion}"`));
  assert.ok(packageManifest.includes(`Executable="app\\${windowsProduct}.exe"`));
  assert.deepEqual(await inventory(input), before, 'Store conversion changed the input candidate');
  assert.equal(artifacts.length, 1);
  assert.equal(path.extname(artifacts[0]), '.appx');
  const bytes = await fs.readFile(artifacts[0]);
  const packagingFiles = {};
  for (const name of ['store-package.mjs', 'store-package-config.mjs', 'verify-store-package.ps1', 'installer-archive.mjs'])
    packagingFiles[name] = createHash('sha256').update(await fs.readFile(new URL(name, import.meta.url))).digest('hex');
  await fs.writeFile(path.join(output, 'store-artifact.json'), JSON.stringify({
    schema: 1, candidateOnly: true, published: false, signed: false, identityVerified: false,
    identity, source, inputFiles: before,
    packagingFiles,
    files: [{ path: path.basename(artifacts[0]), bytes: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }],
  }, null, 2), { flag: 'wx' });
  // Use a command body so verification works under the default Restricted file
  // policy. Do not change the machine's execution policy or import a certificate.
  const verifier = await fs.readFile(new URL('verify-store-package.ps1', import.meta.url), 'utf8');
  const command = `& {\n${verifier}\n} -Directory '${output.replaceAll("'", "''")}'`;
  execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
    { stdio: 'inherit', windowsHide: true, timeout: 120_000 });
  console.log(`Built unsigned Store candidate: ${artifacts[0]}. Not installed or published; Partner Center identity and native acceptance remain required.`);
} finally {
  await fs.rm(stage, { recursive: true, force: true });
}
