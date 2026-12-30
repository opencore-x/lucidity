import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, Platform, Arch } from 'electron-builder';
import { installerConfig, updateMetadataName, requireNotarizationCredentials } from './installer-config.mjs';
import { verifyInstallerContents } from './installer-archive.mjs';
import { buildPairedLanHelper } from './build-paired-lan-helper.mjs';
import { requireHostedSigningHost } from '../../../scripts/desktop-release/hosted-signing-host.mjs';
import { requireHostedWindowsTester } from '../../../scripts/desktop-release/windows-tester.mjs';

const require = createRequire(import.meta.url);
// Read using the same pinned ASAR implementation that writes the installer.
const { readAsar } = createRequire(require.resolve('electron-builder'))('app-builder-lib/out/asar/asar.js');
const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(desktop, '../..');
const args = process.argv.slice(2);
const windowsTester = args.includes('--windows-tester');
const unsignedTest = args.includes('--unsigned-test') || windowsTester;
const [target = process.platform, arch = process.arch, ...extra] = args.filter(arg => !['--unsigned-test', '--windows-tester'].includes(arg));
if (!['darwin', 'win32'].includes(target) || !['arm64', 'x64'].includes(arch) || extra.length)
  throw Error('Usage: pnpm package:installer [darwin|win32] [arm64|x64] [--unsigned-test|--windows-tester]');
if (target !== process.platform) throw Error('Build installers on their native OS; use package for cross-platform unpacked artifacts.');
// Every installer a person can download carries the computer agent. Only a local
// --unsigned-test acceptance build may omit it.
if (!process.env.LUCIDITY_DAEMON_SETUP_PAYLOAD && (!unsignedTest || windowsTester))
  throw Error('Set LUCIDITY_DAEMON_SETUP_PAYLOAD to a prepared daemon setup payload. Downloadable installers must include the computer agent (docs/desktop-distribution.md).');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
if (git('status', '--porcelain')) throw Error('Commit the reviewed source before packaging an identifiable build.');
const manifest = JSON.parse(await fs.readFile(path.join(desktop, 'package.json'), 'utf8'));
const commit = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
if (windowsTester) requireHostedWindowsTester({ commit });
else if (!unsignedTest) {
  if (target !== 'darwin') throw Error('Signed Windows distribution requires an approved hosted signing workflow.');
  requireHostedSigningHost({ commit });
  requireNotarizationCredentials(process.env);
}
const electronVersion = require('electron/package.json').version;
const setupPayload = process.env.LUCIDITY_DAEMON_SETUP_PAYLOAD;
const setupTeam = target === 'darwin' && !unsignedTest && setupPayload
  ? process.env.LUCIDITY_MAC_TEAM_ID ?? process.env.APPLE_TEAM_ID : undefined;
if (target === 'darwin' && !unsignedTest && setupPayload && !/^[A-Z0-9]{10}$/.test(setupTeam ?? ''))
  throw Error('Bundled Mac distribution requires LUCIDITY_MAC_TEAM_ID for native payload verification.');
const setupDigest = setupPayload ? createHash('sha256').update(await fs.readFile(path.join(setupPayload, 'manifest.json'))).digest('hex') : undefined;
const releaseId = `${target === 'darwin' ? 'macos' : 'windows'}-${arch}-${manifest.version}-${tree.slice(0, 20)}${setupDigest ? `-setup-${setupDigest.slice(0, 20)}` : ''}`;
const output = path.join(desktop, 'release', `${releaseId}-installer${windowsTester ? '-windows-tester' : unsignedTest ? '-unsigned-test' : ''}`);
await fs.access(output).then(() => { throw Error(`Artifact already exists: ${output}`); }, error => { if (error.code !== 'ENOENT') throw error; });
const config = installerConfig({ desktop, output, electronVersion,
  platform: target, arch, unsignedTest, windowsTester,
  ...(process.env.LUCIDITY_DESKTOP_TEST_FEED ? { feed: process.env.LUCIDITY_DESKTOP_TEST_FEED } : {}),
  publisher: process.env.LUCIDITY_WINDOWS_PUBLISHER });
const pnpm = process.env.npm_execpath;
if (!pnpm) throw Error('Run this script through corepack pnpm.');
await fs.mkdir(path.dirname(output), { recursive: true });
const staging = await fs.mkdtemp(path.join(desktop, 'release', '.installer-'));
try {
  let setupResources, setupSeal;
  if (setupPayload) {
    const stagedPayload = path.join(staging, 'daemon-setup');
    const { manifestSha256, archiveSha256, archiveBytes, unpackedBytes, files } = JSON.parse(execFileSync(process.execPath,
      ['--import', 'tsx', path.join(desktop, 'scripts/stage-daemon-setup.ts'), path.resolve(setupPayload), stagedPayload,
        `${target}-${arch}`, ...(setupTeam ? ['--mac-team', setupTeam] : [])], { cwd: desktop, encoding: 'utf8' }));
    if (manifestSha256 !== setupDigest || !/^[a-f0-9]{64}$/.test(archiveSha256 ?? ''))
      throw Error('Setup payload changed during packaging.');
    setupSeal = `${manifestSha256}:${archiveSha256}`;
    setupResources = [{ from: stagedPayload, to: 'daemon-setup', filter: ['manifest.json', 'runtime.tgz'] }];
    console.log(`Packed setup runtime: ${files} files / ${unpackedBytes} bytes → ${archiveBytes} archive bytes.`);
  }
  execFileSync(process.execPath, [pnpm, 'build'], { cwd: desktop, stdio: 'inherit',
    env: { ...process.env, LUCIDITY_CODE_RELEASE_ID: releaseId, LUCIDITY_DAEMON_SETUP_SEAL: setupSeal ?? '' } });
  if (target === 'darwin') buildPairedLanHelper(path.join(desktop, 'dist-native', arch, 'lucidity-lan-helper'), arch);
  for (const folder of ['dist', 'dist-main', 'assets'])
    await fs.cp(path.join(desktop, folder), path.join(staging, folder), { recursive: true });
  await fs.copyFile(path.join(desktop, 'LICENSE'), path.join(staging, 'LICENSE'));
  await fs.writeFile(path.join(staging, 'package.json'), JSON.stringify({ name: windowsTester ? 'lucidity-code-tester' : 'lucidity-code',
    productName: config.productName, description: manifest.description, version: manifest.version,
    main: 'dist-main/main.cjs', author: 'OpenCore', private: true, license: manifest.license }));
  const metadata = { ...(setupDigest ? { daemonSetupSha256: setupDigest } : {}), ...(windowsTester ? { channel: 'windows-tester' } : {}), releaseId, platform: target === 'darwin' ? 'macos' : 'windows', signing: unsignedTest ? 'test-only' : 'distribution', arch, version: manifest.version, electronVersion, commit, tree, protocols: [1] };
  await fs.writeFile(path.join(staging, 'build.json'), JSON.stringify(metadata, null, 2));
  // Only the bundled application is packaged. Workspace dependencies and local credentials are excluded.
  const artifacts = await build({ projectDir: desktop, config: { ...config, ...(setupResources ? { extraResources: setupResources } : {}), directories: { ...config.directories, app: staging },
    afterPack: async context => {
      const archive = path.join(context.packager.getResourcesDir(context.appOutDir), 'app.asar');
      const contents = await readAsar(archive);
      const count = await verifyInstallerContents(contents.header, file => contents.readFile(file.split('/').join(path.sep)));
      console.log(`Verified ${count} allowlisted application files and checked for source maps and known credential formats.`);
    },
    afterSign: async context => {
      if (!setupResources) return;
      const installedPayload = path.join(context.packager.getResourcesDir(context.appOutDir), 'daemon-setup');
      // The archive preserves its nested signatures byte for byte.
      execFileSync(process.execPath, ['--import', 'tsx', path.join(desktop, 'scripts/stage-daemon-setup.ts'),
        installedPayload, installedPayload, `${target}-${arch}`, '--verify-only', setupSeal], { cwd: desktop, stdio: 'inherit' });
    } },
    targets: (target === 'darwin' ? Platform.MAC : Platform.WINDOWS).createTarget(target === 'darwin' ? ['dmg', 'zip'] : ['nsis'], arch === 'x64' ? Arch.x64 : Arch.arm64), publish: 'never' });
  const files = [];
  const metadataFile = path.join(output, updateMetadataName(target, arch, windowsTester));
  await fs.access(metadataFile);
  const shipped = new Set([...artifacts, metadataFile]);
  for (const file of await fs.readdir(output)) if (file.endsWith('.blockmap')) shipped.add(path.join(output, file));
  for (const file of shipped) files.push({ path: path.relative(output, file),
    sha512: createHash('sha512').update(await fs.readFile(file)).digest('base64') });
  await fs.writeFile(path.join(output, 'artifact.json'), JSON.stringify({ ...metadata, files }, null, 2));
  console.log(`Built ${output}\nNot published. Verify installation and upgrade on the target machine, then use the approved release process.`);
} finally {
  await fs.rm(staging, { recursive: true, force: true });
}
