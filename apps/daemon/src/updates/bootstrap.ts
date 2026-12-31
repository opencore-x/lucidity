import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { catalogDaemonSupported, compareDaemonVersions, DAEMON_UPDATE_PROTOCOL } from '@lucidity/shared';
import { UpdateBootstrapSchema, type UpdateBootstrap } from './bootstrapConfig.js';
import { UpdateJournal } from './journal.js';
import { fetchReleaseCatalog } from './feed.js';
import { prepareDaemonRuntime, preparedDaemonRuntime } from './installer.js';
import { withInstallationStore } from './installationStore.js';

export function assertBootstrapRuntime(config: UpdateBootstrap, platform = `${process.platform}-${process.arch}`, nodeVersion = process.versions.node) {
  if (!config.release.platforms.includes(platform as typeof config.release.platforms[number]) ||
      compareDaemonVersions(nodeVersion, config.release.nodeMinimum) < 0 || config.release.updateProtocol !== DAEMON_UPDATE_PROTOCOL)
    throw new Error('Bootstrap release does not support this computer, Node version or updater');
}

/** Refresh policy even when setup is retrying an already prepared installation. */
export async function acceptBootstrapCatalog(config: UpdateBootstrap, journal: UpdateJournal,
  options: { fetch?: typeof fetch; signal?: AbortSignal; now?: () => number } = {}) {
  const raw = await fetchReleaseCatalog(config.feedUrl, options);
  journal.acceptManifest(raw, config.keys, options.now?.());
  const policy = journal.read().policy;
  if (policy?.schema !== 2 || policy.distributionPaused || !catalogDaemonSupported(policy, config.release.version) ||
      !isDeepStrictEqual(policy.daemons.find((item) => item.artifact.version === config.release.version)?.artifact, config.release))
    throw new Error('Bootstrap release is not approved by the current signed catalog');
}

/** Prepares only private files. Never starts, stops or replaces an installed OS service. */
export async function prepareUpdateBootstrap(input: unknown, options: { fetch?: typeof fetch; signal?: AbortSignal; now?: () => number } = {}) {
  const config = UpdateBootstrapSchema.parse(input);
  const requestedPollSeconds = (input as Partial<UpdateBootstrap>).pollSeconds;
  assertBootstrapRuntime(config);
  if (!(await stat(config.npmCli)).isFile()) throw new Error('Bootstrap npm CLI is missing');
  const journal = new UpdateJournal(join(config.directory, 'journal'), {
    version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel,
  });
  const configPath = join(config.directory, 'bootstrap.json');
  const runtimes = join(config.directory, 'runtimes');
  const temporary = `${configPath}.${randomUUID()}.tmp`;
  try {
    return await withInstallationStore(runtimes, 'managed', async lease => {
    try {
      const existing = UpdateBootstrapSchema.parse(JSON.parse(await readFile(configPath, 'utf8')));
      // An omitted interval on retry inherits the saved value, including an older default.
      const requested = { ...config, pollSeconds: requestedPollSeconds ?? existing.pollSeconds };
      if (!isDeepStrictEqual(existing, requested)) throw new Error('An existing bootstrap cannot be overwritten; use its configuration');
      const runtime = await preparedDaemonRuntime(runtimes, config.release);
      await lease.inspect(config.release.version);
      if (!(await stat(join(runtime.cwd, 'dist/updateService.js'))).isFile()) throw new Error('Prepared package has no updater entry');
      await acceptBootstrapCatalog(config, journal, options);
      options.signal?.throwIfAborted();
      return { configPath, runtime, supervisorEntry: join(runtime.cwd, 'dist/updateService.js') };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const state = journal.read();
    if (state.pending || state.current.version !== config.release.version || state.current.stateEpoch !== config.release.stateEpoch)
      throw new Error('Existing updater state cannot be reset by bootstrap');
    await acceptBootstrapCatalog(config, journal, options);
    let runtime;
    try { runtime = await preparedDaemonRuntime(runtimes, config.release); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      runtime = await prepareDaemonRuntime(config.release, runtimes, { npmCli: config.npmCli, bundledRuntime: config.bundledRuntime, ...options, lease });
    }
    await lease.inspect(config.release.version);
    const supervisorEntry = join(runtime.cwd, 'dist/updateService.js');
    if (!(await stat(supervisorEntry)).isFile()) throw new Error('Prepared package has no updater entry');
    // Preparation can take minutes. A withdrawal during download must prevent activation.
    await acceptBootstrapCatalog(config, journal, options);
    options.signal?.throwIfAborted();
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(`${JSON.stringify(config, null, 2)}\n`); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, configPath);
    return { configPath, runtime, supervisorEntry };
    });
  } finally {
    try { await rm(temporary, { force: true }); } finally { journal.close(); }
  }
}
