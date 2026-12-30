import { windowsProduct } from './installer-config.mjs';
/** Reproducible local artifacts. Signing, notarization and publication are separate release steps. */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadArtifact } from '@electron/get';
import { setWindowsIcon } from './windows-icon.mjs';
import { buildPairedLanHelper } from './build-paired-lan-helper.mjs';
const require = createRequire(import.meta.url);
const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(desktop, '../..');
const args = process.argv.slice(2);
const target = args[0] ?? process.platform, arch = args[1] ?? process.arch;
if (args.length > 2 || !['darwin', 'win32'].includes(target) || !['arm64', 'x64'].includes(arch))
  throw new Error('Usage: pnpm package [darwin|win32] [arm64|x64]');
if (target === 'darwin' && process.platform !== 'darwin') throw new Error('macOS bundles must be assembled and verified on macOS.');
const run = (command, values, options = {}) => execFileSync(command, values, { cwd: desktop, stdio: 'inherit', ...options });
const git = (...values) => run('git', values, { cwd: root, stdio: 'pipe', encoding: 'utf8' }).trim();
if (git('status', '--porcelain')) throw new Error('Commit the reviewed source before packaging an identifiable build.');
const manifest = JSON.parse(await fs.readFile(path.join(desktop, 'package.json'), 'utf8'));
const electronVersion = require('electron/package.json').version;
const commit = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
const platform = target === 'darwin' ? 'macos' : 'windows';
const releaseId = `${platform}-${arch}-${manifest.version}-${tree.slice(0, 20)}`;
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run this script through corepack pnpm.');
run(process.execPath, [pnpm, 'build'], { env: { ...process.env, LUCIDITY_CODE_RELEASE_ID: releaseId } });
const release = path.join(desktop, 'release'); await fs.mkdir(release, { recursive: true });
const disk = await fs.statfs(release);
if (disk.bavail * disk.bsize < 2 * 1024 ** 3) throw new Error('Free at least 2 GB before packaging.');
const staging = await fs.mkdtemp(path.join(release, '.staging-'));
try {
  const unpacked = path.join(staging, 'electron'); await fs.mkdir(unpacked);
  const local = target === process.platform && arch === process.arch;
  if (local && target === 'darwin') run('/usr/bin/ditto', [path.resolve(require('electron'), '../../..'), path.join(unpacked, 'Electron.app')]);
  else if (local) await fs.cp(path.dirname(require('electron')), unpacked, { recursive: true });
  else {
    // @electron/get verifies the archive against Electron's published SHASUMS256.
    const archive = await downloadArtifact({ version: electronVersion, artifactName: 'electron', platform: target, arch });
    if (process.platform === 'win32') run('powershell.exe', ['-NoProfile', '-Command',
      'Expand-Archive -LiteralPath $env:LUCIDITY_ARCHIVE -DestinationPath $env:LUCIDITY_UNPACK'],
      { env: { ...process.env, LUCIDITY_ARCHIVE: archive, LUCIDITY_UNPACK: unpacked } });
    else run('unzip', ['-q', archive, '-d', unpacked]);
  }
  const bundle = target === 'darwin' ? path.join(staging, 'Lucidity Code.app') : path.join(staging, windowsProduct);
  await fs.rename(target === 'darwin' ? path.join(unpacked, 'Electron.app') : unpacked, bundle);
  const resources = path.join(bundle, target === 'darwin' ? 'Contents/Resources' : 'resources');
  await fs.rm(path.join(resources, 'default_app.asar'), { force: true });
  const application = path.join(resources, 'app'); await fs.mkdir(application, { recursive: true });
  for (const folder of ['dist', 'dist-main', 'assets']) await fs.cp(path.join(desktop, folder), path.join(application, folder), { recursive: true });
  await fs.copyFile(path.join(desktop, 'LICENSE'), path.join(application, 'LICENSE'));
  await fs.writeFile(path.join(application, 'package.json'), JSON.stringify({ name: 'lucidity-code', productName: target === 'win32' ? windowsProduct : 'Lucidity', version: manifest.version, main: 'dist-main/main.cjs', license: manifest.license }, null, 2));
  const metadata = { releaseId, platform, arch, version: manifest.version, electronVersion, commit, tree, protocols: [1], signing: 'local-only' };
  await fs.writeFile(path.join(application, 'build.json'), JSON.stringify(metadata, null, 2));
  if (target === 'darwin') {
    const plist = path.join(bundle, 'Contents/Info.plist');
    const set = (key, value) => run('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist], { stdio: 'pipe' });
    set('CFBundleDisplayName', 'Lucidity Build');
    set('CFBundleIdentifier', 'com.opencore.lucidity.code'); set('CFBundleShortVersionString', manifest.version);
    set('CFBundleVersion', manifest.version); set('CFBundleIconFile', 'lucidity-code.icns');
    await fs.copyFile(path.join(desktop, 'assets/icon.icns'), path.join(resources, 'lucidity-code.icns'));
    const helper = path.join(resources, 'lucidity-lan-helper');
    buildPairedLanHelper(helper, arch);
    // --deep does not reach executables kept in Resources.
    run('/usr/bin/codesign', ['--force', '--sign', '-', helper]);
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle]);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  } else {
    const executable = path.join(bundle, `${windowsProduct}.exe`);
    await fs.rename(path.join(bundle, 'electron.exe'), executable);
    await setWindowsIcon(executable, path.join(desktop, 'assets/icon.ico'));
  }
  const output = path.join(release, releaseId);
  // No replacement of an existing artifact: retain previous acceptance evidence.
  await fs.access(output).then(() => { throw new Error(`Artifact already exists: ${output}`); }, (error) => { if (error.code !== 'ENOENT') throw error; });
  await fs.mkdir(output); await fs.rename(bundle, path.join(output, path.basename(bundle)));
  const files = [];
  async function inventory(directory, prefix = '') {
    for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = path.posix.join(prefix, entry.name), file = path.join(directory, entry.name);
      if (entry.isDirectory()) await inventory(file, relative);
      else if (entry.isFile()) files.push({ path: relative, sha256: createHash('sha256').update(await fs.readFile(file)).digest('hex') });
    }
  }
  await inventory(path.join(output, path.basename(bundle)));
  await fs.writeFile(path.join(output, 'artifact.json'), JSON.stringify({ ...metadata, files }, null, 2));
  console.log(`Built ${output}\nLocal acceptance artifact only. Publish compatibility and sign for distribution through the release workflow.`);
} finally { await fs.rm(staging, { recursive: true, force: true }); }
