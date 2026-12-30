import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DESKTOP_RELEASE_REPO, updateMetadataName, WINDOWS_TESTER_DOWNLOADS } from './installer-config.mjs';

// Parse the same YAML format as the pinned updater.
const require = createRequire(import.meta.url);
const { load, JSON_SCHEMA } = createRequire(require.resolve('electron-updater'))('js-yaml');
const hashSchema = z.string().regex(/^[A-Za-z0-9+/]{86}==$/);
const artifactSchema = z.object({
  channel: z.literal('windows-tester').optional(),
  daemonSetupSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  releaseId: z.string(), platform: z.enum(['macos', 'windows']), arch: z.enum(['arm64', 'x64']),
  version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
  electronVersion: z.string(), commit: z.string().regex(/^[a-f0-9]{40}$/), tree: z.string().regex(/^[a-f0-9]{40}$/),
  protocols: z.array(z.number().int().positive()).min(1), signing: z.enum(['distribution', 'test-only']),
  files: z.array(z.object({ path: z.string(), sha512: hashSchema }).strict()).min(1).max(10),
}).strict();
const macTargets = ['macos-arm64', 'macos-x64'];
const requiredTargets = [...macTargets, 'windows-x64'];

async function regularFile(file, maxBytes) {
  const info = await lstat(file);
  if (!info.isFile() || info.size === 0 || info.size >= maxBytes) throw Error(`Invalid or oversized release file: ${file}`);
  return info;
}
async function boundedText(file) {
  await regularFile(file, 64 * 1024);
  return readFile(file, 'utf8');
}
async function sha512(file) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('base64');
}

/** Checks local receipts and updater metadata. OS signature/native acceptance remains a release gate. */
export async function verifyInstaller(directory, { allowUnsignedTest = false, receipt = path.join(directory, 'artifact.json') } = {}) {
  const artifact = artifactSchema.parse(JSON.parse(await boundedText(receipt)));
  const { platform, arch, version, tree } = artifact;
  const tester = artifact.channel === 'windows-tester';
  if (tester && (!allowUnsignedTest || artifact.signing !== 'test-only' || platform !== 'windows' || arch !== 'x64'))
    throw Error('Tester artifacts are only valid for the unsigned Windows x64 tester channel');
  if (artifact.signing !== 'distribution' && !allowUnsignedTest) throw Error('Unsigned test installers cannot enter a distribution release');
  if (artifact.releaseId !== `${platform}-${arch}-${version}-${tree.slice(0, 20)}${artifact.daemonSetupSha256 ? `-setup-${artifact.daemonSetupSha256.slice(0, 20)}` : ''}`) throw Error('Installer release identity does not match its source');
  const os = platform === 'macos' ? 'darwin' : 'win32';
  const legacyBase = `Lucidity-Code-${tester ? "Tester-" : ""}${version}-${os}-${arch}`;
  const windowsBase = `Lucidity-Build-${version}-windows-${arch}`;
  const base = platform === 'windows' && artifact.files.some(file => file.path === `${windowsBase}.exe`)
    ? windowsBase
    : legacyBase;
  const binaries = (platform === 'macos' ? ['zip', 'dmg'] : ['exe']).map(ext => `${base}.${ext}`);
  const metadataName = updateMetadataName(os, arch, tester);
  const expected = new Set([...binaries, ...binaries.map(name => `${name}.blockmap`), metadataName]);
  if (artifact.files.length !== expected.size || new Set(artifact.files.map(file => file.path)).size !== expected.size ||
      artifact.files.some(file => !expected.has(file.path))) throw Error('Installer receipt must contain exactly its binaries, blockmaps and updater metadata');
  const files = new Map();
  for (const file of artifact.files) {
    const source = path.join(directory, file.path);
    const info = await regularFile(source, 2 * 1024 ** 3);
    if (await sha512(source) !== file.sha512) throw Error(`Release checksum mismatch: ${file.path}`);
    files.set(file.path, { ...file, source, size: info.size });
  }
  const metadata = load(await boundedText(path.join(directory, metadataName)), { schema: JSON_SCHEMA });
  if (!metadata || metadata.version !== version || !Array.isArray(metadata.files) || metadata.files.length !== binaries.length ||
      new Set(metadata.files.map(file => file?.url)).size !== binaries.length) throw Error('Updater metadata version or file list differs from installer');
  for (const entry of metadata.files) {
    const file = files.get(entry?.url);
    if (!binaries.includes(entry?.url) || !file || entry.sha512 !== file.sha512 || entry.size !== file.size)
      throw Error('Updater metadata must name the exact local release binaries and checksums');
  }
  const updateFile = files.get(binaries[0]);
  if (metadata.path !== updateFile.path || metadata.sha512 !== updateFile.sha512 || metadata.packages != null)
    throw Error('Updater fallback metadata differs from the release binary');
  return { artifact, files: [...files.values()], installer: binaries[platform === 'macos' ? 1 : 0], metadataName };
}

// Mac 0.4.0 and 0.5.0 shipped without the computer agent because nothing required it.
function requireDaemonSetup(artifact) {
  if (!artifact.daemonSetupSha256) throw Error(`${artifact.releaseId} does not include the computer agent. Build it with LUCIDITY_DAEMON_SETUP_PAYLOAD set.`);
}

/** Assembles only public binaries, never source trees, credentials or build directories. Does not publish. */
export async function assembleDesktopRelease(directories, destination, { macOnly = false } = {}) {
  const releases = await Promise.all(directories.map(directory => verifyInstaller(path.resolve(directory))));
  for (const { artifact } of releases) requireDaemonSetup(artifact);
  const targets = releases.map(({ artifact }) => `${artifact.platform}-${artifact.arch}`).sort();
  if (JSON.stringify(targets) !== JSON.stringify(macOnly ? macTargets : requiredTargets)) {
    throw Error(macOnly
      ? 'A Mac-only release requires exactly Apple Silicon and Intel Mac installers'
      : 'A stable release requires exactly Apple Silicon, Intel Mac and Windows x64 installers');
  }
  const first = releases[0].artifact;
  for (const { artifact } of releases) {
    for (const field of ['version', 'commit', 'tree', 'electronVersion', 'protocols'])
      if (JSON.stringify(artifact[field]) !== JSON.stringify(first[field])) throw Error(`Release installers disagree on ${field}`);
  }
  const output = path.resolve(destination);
  // Reserve without replacing an earlier release or another assembler's work.
  await mkdir(output);
  try {
    const assets = [];
    const downloads = [];
    const tag = `desktop-v${first.version}`;
    for (const release of releases.sort((a, b) => a.artifact.releaseId.localeCompare(b.artifact.releaseId))) {
      for (const file of release.files) {
        const target = path.join(output, file.path);
        await copyFile(file.source, target, constants.COPYFILE_EXCL);
        // Catch source changes while copying; do not trust the earlier read alone.
        if (await sha512(target) !== file.sha512) throw Error(`Copied release checksum mismatch: ${file.path}`);
        assets.push({ name: file.path, sha512: file.sha512, size: file.size });
      }
      downloads.push({ releaseId: release.artifact.releaseId, platform: release.artifact.platform, arch: release.artifact.arch,
        url: `https://github.com/${DESKTOP_RELEASE_REPO}/releases/download/${tag}/${release.installer}` });
    }
    assets.sort((a, b) => a.name.localeCompare(b.name));
    const manifest = { schema: 1, version: first.version, commit: first.commit, tree: first.tree,
      electronVersion: first.electronVersion, protocols: first.protocols, tag, downloads, assets };
    await writeFile(path.join(output, 'downloads.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    await writeFile(path.join(output, 'SHA512SUMS'), assets.map(file =>
      `${Buffer.from(file.sha512, 'base64').toString('hex')}  ${file.name}\n`).join(''), { flag: 'wx' });
    return manifest;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

/** Explicitly authorized Windows trials only. Never assembles a stable/latest release. */
export async function assembleWindowsTester(directory, destination) {
  const release = await verifyInstaller(path.resolve(directory), { allowUnsignedTest: true });
  if (release.artifact.channel !== 'windows-tester') throw Error('Expected an explicitly enrolled Windows tester installer');
  requireDaemonSetup(release.artifact);
  const output = path.resolve(destination);
  await mkdir(output);
  try {
    for (const file of release.files) {
      const target = path.join(output, file.path);
      await copyFile(file.source, target, constants.COPYFILE_EXCL);
      if (await sha512(target) !== file.sha512) throw Error(`Copied tester checksum mismatch: ${file.path}`);
    }
    const assets = release.files.map(({ path: name, sha512, size }) => ({ name, sha512, size }));
    const manifest = { schema: 1, channel: 'windows-tester', tag: 'windows-tester', prerelease: true,
      version: release.artifact.version, commit: release.artifact.commit, tree: release.artifact.tree,
      releaseId: release.artifact.releaseId, url: WINDOWS_TESTER_DOWNLOADS + release.installer, assets };
    await writeFile(path.join(output, `tester-${manifest.version}.json`), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    await writeFile(path.join(output, `SHA512SUMS-${manifest.version}`), assets.map(file =>
      `${Buffer.from(file.sha512, 'base64').toString('hex')}  ${file.name}\n`).join(''), { flag: 'wx' });
    return manifest;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tester = process.argv[2] === '--windows-tester';
  const macOnly = process.argv[2] === '--mac-only';
  const [output, ...inputs] = process.argv.slice(tester || macOnly ? 3 : 2);
  const targetCount = tester ? 1 : (macOnly ? macTargets : requiredTargets).length;
  if (!output || inputs.length !== targetCount || [output, ...inputs].some(arg => arg.startsWith('--')))
    throw Error('Usage: node scripts/release-assets.mjs [--mac-only|--windows-tester] OUTPUT INSTALLER...');
  const release = tester ? await assembleWindowsTester(inputs[0], output) : await assembleDesktopRelease(inputs, output, { macOnly });
  console.log(`Assembled ${release.tag} at ${path.resolve(output)}. Not published; exact-candidate approval and native upgrade acceptance are still required.`);
}
