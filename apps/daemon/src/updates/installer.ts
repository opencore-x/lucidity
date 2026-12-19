import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rename, rm, rmdir, stat, realpath } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Parser, Unpack } from 'tar';
import { DaemonReleaseSchema, type DaemonRelease, DAEMON_UPDATE_PROTOCOL } from '@lucidity/shared';
import { downloadDaemonRelease, RUNTIME_DOWNLOAD_TIMEOUT_MS } from './download.js';
import { InstallationStore, withInstallationStore, writeMetadata, owned } from './installationStore.js';
import { relocateRuntimeLinks } from './relocateLinks.js';
import { validateAssembledRuntime } from './assembledRuntime.js';
import { copyBundledRuntime } from './bundledRuntime.js';
import type { UpdateBootstrap } from './bootstrapConfig.js';

const exec = promisify(execFile);
const PACKAGE = '@opencorelabs/lucidity';
const MAX_JSON = 20 * 1024 * 1024;

function safePath(path: string): boolean {
  return !!path && !/[\\:\0]/.test(path) && path.split('/').every((part) =>
    !!part && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

async function json(path: string): Promise<any> {
  if ((await stat(path)).size > MAX_JSON) throw new Error('Runtime metadata exceeds size limit');
  return JSON.parse(await readFile(path, 'utf8'));
}

/** Signed archives contain files/directories only, never links, device nodes or local config. */
async function unpack(archive: string, destination: string, signal?: AbortSignal, assembled = false): Promise<void> {
  let bytes = 0;
  let count = 0;
  const paths = new Set<string>();
  // Validate the entire archive before scheduling filesystem writes. Parser aborts
  // cannot race staging cleanup with Unpack's outstanding asynchronous writes.
  const output = new Parser({ strict: true, maxDecompressionRatio: 100, filter(path, entry) {
      const clean = path.replace(/\/$/, '');
      const key = clean.toLowerCase();
      const type = 'type' in entry ? entry.type : undefined;
      const allowed = safePath(clean) && (clean === 'package' || clean.startsWith('package/')) &&
        !clean.split('/').some((part) => /^(?:\.npmrc|\.git|\.env(?:\..*)?)$/i.test(part) || (!assembled && part === 'node_modules'))
        && !/\.(p8|p12|key)$/i.test(clean) &&
        (type === 'File' || type === 'Directory') && !paths.has(key) &&
        Number.isSafeInteger(entry.size) && entry.size >= 0 && ++count <= 100_000 && (bytes += entry.size) <= 2 * 1024 ** 3;
      if (!allowed) { output.abort(new Error('Release archive contains an unsafe or oversized entry')); return false; }
      paths.add(key);
      return false; // Inspect headers and consume bodies without extracting.
    } });
  await pipeline(createReadStream(archive), output, { signal });
  signal?.throwIfAborted();
  // Drain any writes already started before observing cancellation and removing staging.
  await pipeline(createReadStream(archive), new Unpack({ cwd: destination, strip: 1, strict: true,
    noMtime: true, preservePaths: false, maxDecompressionRatio: 100, filter: () => !signal?.aborted }));
  signal?.throwIfAborted();
}

/** Validate package identity and the signed dependency lock for both distribution formats. */
export async function validateRuntimePackage(directory: string, release: DaemonRelease, managed = true): Promise<void> {
  const manifest = await json(join(directory, 'package.json'));
  if (manifest.name !== PACKAGE || manifest.version !== release.version || manifest.type !== 'module')
    throw new Error('Runtime package identity differs from release');
  if (managed && (manifest.lucidityUpdate?.protocol !== DAEMON_UPDATE_PROTOCOL || manifest.lucidityUpdate?.stateEpoch !== release.stateEpoch))
    throw new Error('Runtime does not declare the managed update contract');
  const lock = await json(join(directory, 'npm-shrinkwrap.json'));
  if (lock.lockfileVersion !== 3 || lock.name !== PACKAGE || lock.version !== release.version || !lock.packages || typeof lock.packages !== 'object')
    throw new Error('Runtime requires a version-3 published dependency lock');
  const root = lock.packages[''];
  if (root?.name !== PACKAGE || root?.version !== release.version ||
      !isDeepStrictEqual(root.dependencies ?? {}, manifest.dependencies ?? {}) ||
      !isDeepStrictEqual(root.optionalDependencies ?? {}, manifest.optionalDependencies ?? {}))
    throw new Error('Runtime dependency lock does not match its manifest');
  for (const [path, value] of [['', manifest], ...Object.entries(lock.packages)] as [string, any][]) {
    for (const deps of [value?.dependencies, value?.optionalDependencies, value?.devDependencies]) {
      for (const spec of Object.values(deps ?? {})) {
        if (typeof spec !== 'string' || /[\\\0]/.test(spec) ||
            (/[/:]/.test(spec) && !(path === '' && spec.startsWith('file:vendor/') && safePath(spec.slice(5))) && !/^npm:[@a-zA-Z0-9/_.-]+@[^:/]+$/.test(spec)))
          throw new Error('Dependency specifier must use the registry or a root vendored package');
      }
    }
  }
  for (const [path, raw] of Object.entries(lock.packages)) {
    if (!path) continue;
    if (!safePath(path) || (!path.startsWith('node_modules/') && !path.startsWith('vendor/')))
      throw new Error('Dependency lock escapes the runtime');
    const entry = raw as Record<string, unknown>;
    if (!entry || typeof entry !== 'object') throw new Error('Invalid locked dependency');
    if (entry.link) {
      if (entry.link !== true || typeof entry.resolved !== 'string' || !safePath(entry.resolved) || !entry.resolved.startsWith('vendor/'))
        throw new Error('Only vendored runtime links are allowed');
      const target = await realpath(join(directory, entry.resolved));
      const inside = relative(await realpath(directory), target);
      if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('Vendored runtime link escapes installation');
    } else if (path.startsWith('vendor/') && entry.resolved === undefined) {
      await stat(join(directory, path, 'package.json'));
    } else {
      if (typeof entry.resolved !== 'string' || typeof entry.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity))
        throw new Error('Every registry dependency needs locked SHA-512 integrity');
      const url = new URL(entry.resolved);
      if (url.origin !== 'https://registry.npmjs.org' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('.tgz'))
        throw new Error('Dependency lock contains an unsupported download origin');
    }
  }
  for (const entry of ['bin/lucidity.js', 'dist/index.js'])
    if (!(await stat(join(directory, entry))).isFile()) throw new Error('Runtime entry point is missing');
}

/** Never install into the global npm prefix or change the current installation. */
type PrepareOptions = {
  /** Bootstrap supplies the npm CLI entry; invoke through Node, never a shell/.cmd file. */
  npmCli: string;
  bundledRuntime?: UpdateBootstrap['bundledRuntime'];
  fetch?: typeof fetch;
  signal?: AbortSignal;
  lease?: InstallationStore;
};

export function prepareDaemonRuntime(release: DaemonRelease, store: string, options: PrepareOptions) {
  return prepareRuntime(release, store, options, 'managed', release.version);
}

/** Explicit local development input shares the guarded extraction and locked npm installer. */
export async function prepareDevelopmentRuntime(archive: string, version: string, store: string, options: PrepareOptions) {
  if ((await owned(archive, false)).size > 512 * 1024 ** 2) throw new Error('Development archive exceeds size limit');
  const bytes = await readFile(archive);
  const name = `${version}-dev-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;
  const release: DaemonRelease = { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, bytes: bytes.length,
    platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', stateEpoch: 1, updateProtocol: 1 };
  const runtime = await prepareRuntime(release, store, { ...options, fetch: async () => new Response(bytes) }, 'development', name);
  return { ...runtime, name };
}

/** Build-machine operation only: resolve a reviewed source archive into a candidate.
 * Uses the development store; managed installation never calls this npm path.
 */
export async function prepareReleaseBuild(archive: string, input: DaemonRelease, store: string,
  options: Pick<PrepareOptions, 'npmCli' | 'signal'>) {
  const release = DaemonReleaseSchema.parse(input);
  if (release.runtimeArchives) throw Error('Build from the source declaration before assembling platform archives');
  if (!release.platforms.includes(`${process.platform}-${process.arch}` as DaemonRelease['platforms'][number]))
    throw Error('Build the runtime on a declared target platform');
  if (!isAbsolute(archive) || (await owned(archive, false)).size !== release.bytes)
    throw Error('Use an absolute source archive matching the release size');
  const bytes = await readFile(archive);
  if (bytes.length !== release.bytes || `sha512-${createHash('sha512').update(bytes).digest('base64')}` !== release.integrity)
    throw Error('Build source archive integrity differs from release');
  const name = `${release.version}-build-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;
  const runtime = await prepareRuntime(release, store, { ...options, fetch: async () => new Response(bytes) },
    'development', name, true);
  return { ...runtime, name, release, platform: `${process.platform}-${process.arch}` };
}

async function prepareRuntime(release: DaemonRelease, store: string, options: PrepareOptions,
  kind: 'managed' | 'development', name: string, managedContract = kind === 'managed'): Promise<{ entry: string; cwd: string }> {
  DaemonReleaseSchema.parse(release);
  if (kind === 'development' && !isAbsolute(options.npmCli)) throw new Error('Bootstrap must supply an absolute npm CLI path');
  const root = resolve(store);
  return withInstallationStore(root, kind, async lease => {
  const destination = lease.slot(name);
  try {
    await owned(destination, true);
    const cwd = join(destination, lease.packageRelative());
    const receipt = DaemonReleaseSchema.parse(await json(join(cwd, '.lucidity-release.json')));
    if (!isDeepStrictEqual(receipt, release)) throw new Error('Prepared runtime differs from artifact');
    await validateRuntimePackage(cwd, release, managedContract);
    await lease.inspect(name);
    await lease.recordPrepared(name, release.integrity);
    return { cwd, entry: join(cwd, 'dist/index.js') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const staging = await mkdtemp(join(root, '.prepare-'));
  const runtime = join(staging, 'runtime');
  await writeMetadata(join(staging, '.lucidity-stage.json'), { schema: 1, kind: lease.kind });
  // Leave time for extraction and validation even after a slow runtime transfer.
  const budget = kind === 'managed' && !options.bundledRuntime ? RUNTIME_DOWNLOAD_TIMEOUT_MS + 5 * 60_000 : 15 * 60_000;
  const signal = AbortSignal.any([AbortSignal.timeout(budget), ...(options.signal ? [options.signal] : [])]);
  try {
    await mkdir(runtime, { mode: 0o700 });
    if (options.bundledRuntime) {
      if (kind !== 'managed') throw new Error('Bundled runtimes require managed installation');
      await copyBundledRuntime(options.bundledRuntime, release, runtime, signal);
      const receipt = DaemonReleaseSchema.parse(await json(join(runtime, '.lucidity-release.json')));
      if (!isDeepStrictEqual(receipt, release)) throw new Error('Bundled runtime receipt differs from release');
    } else {
      const archive = join(staging, 'release.tgz');
      await downloadDaemonRelease(release, archive, { fetch: options.fetch, signal, assembled: kind === 'managed' });
      await unpack(archive, runtime, signal, kind === 'managed');
      await validateRuntimePackage(runtime, release, managedContract);
      if (kind === 'managed') {
        await validateAssembledRuntime(runtime, release);
      } else {
        const lockBefore = await readFile(join(runtime, 'npm-shrinkwrap.json'));
        const userConfig = join(staging, 'user.npmrc');
        const globalConfig = join(staging, 'global.npmrc');
        await writeFile(userConfig, '', { mode: 0o600 });
        await writeFile(globalConfig, '', { mode: 0o600 });
        // Do not inherit npm overrides, auth tokens, NODE_OPTIONS or custom script shells.
        const env: NodeJS.ProcessEnv = {};
        for (const key of ['PATH', 'HOME', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'])
          if (process.env[key] !== undefined) env[key] = process.env[key];
        const common = ['--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', '--registry=https://registry.npmjs.org/',
          `--userconfig=${userConfig}`, `--globalconfig=${globalConfig}`, `--cache=${join(staging, 'cache')}`];
        await exec(process.execPath, [options.npmCli, 'ci', '--install-links=false', ...common],
          { cwd: runtime, env, signal, timeout: 10 * 60_000, maxBuffer: 1024 * 1024, windowsHide: true });
        await exec(process.execPath, [options.npmCli, 'ls', '--all', '--json', ...common],
          { cwd: runtime, env, signal, timeout: 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
        if (!(await readFile(join(runtime, 'npm-shrinkwrap.json'))).equals(lockBefore)) throw new Error('Installer modified the signed dependency lock');
      }
      await writeFile(join(runtime, '.lucidity-release.json'), JSON.stringify(release), { mode: 0o600, flag: 'wx' });
    }
    await validateRuntimePackage(runtime, release, managedContract);
    signal.throwIfAborted();
    // Build the entire slot in marked staging, then publish it with one rename.
    // A crash cannot leave final node_modules parents without their runtime.
    const publication = join(staging, 'slot');
    const publishedPackage = join(publication, lease.packageRelative());
    await mkdir(resolve(publishedPackage, '..'), { recursive: true, mode: 0o700 });
    await relocateRuntimeLinks(runtime, join(destination, lease.packageRelative()));
    await rename(runtime, publishedPackage);
    // Older installers could leave an empty reservation. Never remove a link or
    // nonempty installation while reclaiming that reservation.
    try {
      await owned(destination, true);
      await rmdir(destination);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await rename(publication, destination);
    const installed = join(destination, lease.packageRelative());
    await lease.recordPrepared(name, release.integrity);
    await lease.inspect(name);
    return { entry: join(installed, 'dist/index.js'), cwd: installed };
  } finally {
    await lease.assertLocked(); await owned(staging, true);
    await rm(staging, { recursive: true, force: true });
  }
  }, options.lease);
}

/** Read a prepared slot against the current signed declaration before launching it. */
export async function preparedDaemonRuntime(store: string, release: DaemonRelease): Promise<{ entry: string; cwd: string }> {
  DaemonReleaseSchema.parse(release);
  const cwd = join(resolve(store), release.version, 'runtime');
  const receipt = DaemonReleaseSchema.parse(await json(join(cwd, '.lucidity-release.json')));
  if (!isDeepStrictEqual(receipt, release)) throw new Error('Prepared runtime differs from signed release');
  await validateRuntimePackage(cwd, release);
  return { cwd, entry: join(cwd, 'dist/index.js') };
}
