import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmdirSync, statfsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { api, command, findApproval, root } from '../../../scripts/prerelease/verify.mjs';

export const desktop = path.join(root, 'apps/desktop');
const platforms = { 'mac-only': ['darwin-arm64', 'darwin-x64'], 'windows-tester': ['win32-x64'] };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => command('git', args);

function read(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 4 * 1024 * 1024) throw Error(`Invalid packaging input: ${file}`);
  return readFileSync(file);
}
export const json = file => JSON.parse(read(file).toString());

export function checkout() {
  if (git('status', '--porcelain', '--untracked-files=normal')) throw Error('Packaging requires a clean checkout.');
  return {
    commit: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'),
    parents: git('show', '-s', '--format=%P').split(' '),
    version: json(path.join(desktop, 'package.json')).version,
    daemon: json(path.join(root, 'npm/package.json')).version,
  };
}

export function requireMain(source, main = api('git/ref/heads/main').object.sha) {
  if (source.commit !== main) throw Error('The checkout is not the current GitHub main commit.');
}

export function approval(source, lookup = findApproval) {
  const receipt = lookup({ tree: source.tree });
  const matches = receipt.pr === null
    ? receipt.commit === source.commit && receipt.head === source.commit && receipt.base === null
    : Number.isSafeInteger(receipt.pr) && receipt.pr > 0 && isDeepStrictEqual(source.parents, [receipt.base, receipt.head]);
  if (!matches || receipt.approved !== true || receipt.tree !== source.tree || receipt.scope?.desktop !== true)
    throw Error('Require Prerelease approval with desktop checks for this exact main candidate.');
  return receipt.runId;
}

export function requireHost(target, { platform = process.platform, arch = process.arch,
  hardware = () => JSON.parse(command('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json'])).SPHardwareDataType[0].machine_name,
} = {}) {
  if (target === 'mac-only' && platform === 'darwin' && arch === 'arm64' && hardware() === 'Mac mini') return;
  if (target === 'windows-tester' && platform === 'win32' && arch === 'x64') return;
  throw Error('Use the Apple Silicon Mac mini for Mac or native Windows x64 for the tester.');
}

export function requireSpace(directories = [desktop, tmpdir()], stats = statfsSync) {
  for (const dir of directories) {
    const { bavail, bsize } = stats(dir);
    if (!(bavail * bsize >= 10 * 1024 ** 3)) throw Error(`Keep at least 10 GiB free on ${dir}.`);
  }
}

export function withPackagingLock(run, home = homedir()) {
  const lock = path.join(home, '.lucidity-desktop-packaging.lock');
  mkdirSync(lock, { mode: 0o700 });
  try { return run(); } finally { rmdirSync(lock); }
}

export function verifySetup(bundle, daemon) {
  const { directory, manifestSha256, platform } = bundle;
  if (typeof directory !== 'string' || typeof manifestSha256 !== 'string' || !path.isAbsolute(directory) || !/^[a-f0-9]{64}$/.test(manifestSha256)) throw Error('Expected a finalized payload path and SHA-256.');
  const raw = read(path.join(directory, 'manifest.json'));
  if (sha256(raw) !== manifestSha256) throw Error('Setup manifest differs from the reviewed SHA-256.');
  const { schema, platform: actual, apiUrl, bootstrap, files } = JSON.parse(raw.toString());
  if (schema !== 1 || actual !== platform || apiUrl !== 'https://api.lucidity.build' ||
      bootstrap?.channel !== 'internal' || bootstrap.feedUrl !== 'https://api.lucidity.my/computer-releases/catalogs/internal.json')
    throw Error('Wrong setup platform, API or bootstrap feed.');
  const { release } = bootstrap;
  if (release?.version !== daemon || !Array.isArray(release.platforms) || !release.platforms.includes(platform) || !release.runtimeArchives ||
      !isDeepStrictEqual(Object.keys(release.runtimeArchives).sort(), [...release.platforms].sort()) ||
      !release.platforms.every(key => release.runtimeArchives[key]?.integrity))
    throw Error('Expected the finalized runtime matrix for the committed daemon version.');
  const metadata = name => {
    const bytes = read(path.join(directory, 'lucidity', name));
    if (sha256(bytes) !== files?.[`lucidity/${name}`]) throw Error(`Unverified setup file: ${name}`);
    return JSON.parse(bytes.toString());
  };
  const pkg = metadata('package.json');
  if (pkg.name !== '@opencorelabs/lucidity' || pkg.version !== daemon || pkg.lucidityUpdate?.protocol !== 1 ||
      !isDeepStrictEqual(metadata('.lucidity-release.json'), release))
    throw Error('The installed daemon package or receipt differs from the finalized release.');
  return bootstrap;
}

export function planPackaging(config, source, base = desktop) {
  const { target, main, payloads } = config;
  if (typeof target !== 'string' || !Object.hasOwn(platforms, target) || !Array.isArray(payloads) || payloads.length !== platforms[target].length)
    throw Error('Choose mac-only or windows-tester and provide the exact finalized payload set.');
  if (!/^[a-f0-9]{40}$/.test(main) || main !== source.commit) throw Error('Pin the full main SHA matching HEAD.');
  const tester = target === 'windows-tester';
  const release = path.join(base, 'release');
  const output = path.join(release, `native-${target}-${main}`);
  let bootstrap;
  const builds = platforms[target].map(platform => {
    const bundle = payloads.find(item => item.platform === platform);
    if (!bundle) throw Error(`Missing finalized setup for ${platform}.`);
    const current = verifySetup(bundle, source.daemon);
    if (bootstrap && !isDeepStrictEqual(bootstrap, current)) throw Error('Payloads disagree on daemon release or bootstrap trust.');
    bootstrap = current;
    const arch = platform.split('-')[1];
    const releaseId = `${tester ? 'windows' : 'macos'}-${arch}-${source.version}-${source.tree.slice(0, 20)}-setup-${bundle.manifestSha256.slice(0, 20)}`;
    const installer = path.join(release, releaseId + (tester ? '-installer-windows-tester' : '-installer'));
    return { platform, arch, directory: bundle.directory, manifestSha256: bundle.manifestSha256, releaseId, installer };
  });
  for (const dir of [output, ...builds.map(build => build.installer)]) {
    try { lstatSync(dir); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw Error(`Refusing existing output: ${dir}`);
  }
  return { target, source, output, builds };
}
