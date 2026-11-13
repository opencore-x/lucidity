import { writeFileSync, renameSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DAEMON_UPDATE_PROTOCOL } from '@lucidity/shared';
import { CONFIG_DIR, loadConfig } from '../config.js';
import { computerId } from '../room/computer.js';
import { DaemonLease } from '../daemonLease.js';
import { UpdateJournal } from './journal.js';
import { ProcessRuntimeHost } from './processHost.js';
import { prepareDaemonRuntime, preparedDaemonRuntime } from './installer.js';
import { daemonRolloutBucket } from './releases.js';
import { fetchReleaseCatalog } from './feed.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
export { UpdateBootstrapSchema } from './bootstrapConfig.js';
import { UpdateService } from './service.js';
import { connectUpdateControl } from './connection.js';

/** The bootstrap installer must prepare its initial slot before invoking this service. */
export function startUpdateService(configPath: string) {
  if (!isAbsolute(configPath)) throw new Error('Expected an absolute bootstrap configuration path');
  const config = readUpdateBootstrap(configPath);
  const identity = computerId(join(CONFIG_DIR, 'computer-id'));
  const journal = new UpdateJournal(join(config.directory, 'journal'), {
    version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel,
  });
  const runtimes = join(config.directory, 'runtimes');
  const host = new ProcessRuntimeHost({
    assertStopped: () => { const lease = new DaemonLease(CONFIG_DIR); lease.close(); },
    resolveRuntime: async (version) => {
      const policy = journal.read().policy;
      const release = (policy?.schema === 2 ? policy.daemons.find((entry) => entry.artifact.version === version)?.artifact : undefined)
        ?? (config.release.version === version ? config.release : undefined);
      if (!release) throw new Error('No trusted declaration for the selected daemon runtime');
      return preparedDaemonRuntime(runtimes, release);
    },
  });
  let binding: { accountId: string; computerId: string } | undefined;
  let connection: ReturnType<typeof connectUpdateControl> | undefined;
  const service = new UpdateService({
    journal, host, keys: config.keys, binding: () => binding, liveCapabilities: () => host.capabilities,
    environment: () => ({ managed: true, platform: `${process.platform}-${process.arch}`, nodeVersion: process.versions.node,
      updateProtocol: DAEMON_UPDATE_PROTOCOL, rolloutBucket: daemonRolloutBucket(identity, journal.read().policy?.rollout.salt ?? 'bootstrap') }),
    fetchCatalog: (signal) => fetchReleaseCatalog(config.feedUrl, { signal }),
    prepare: async (release, signal) => {
      try { await preparedDaemonRuntime(runtimes, release); return; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      await prepareDaemonRuntime(release, runtimes, { npmCli: config.npmCli, signal });
    },
    onStatus: (status) => {
      const path = join(config.directory, 'status.json');
      try {
        writeFileSync(`${path}.tmp`, JSON.stringify(status), { mode: 0o600 });
        renameSync(`${path}.tmp`, path);
      } finally { connection?.publish({ type: 'update_status', protocol: DAEMON_UPDATE_PROTOCOL, status, devices: service.deviceStates(), doctor: binding ? service.doctorStates() : undefined }); }
    },
  });
  connection = connectUpdateControl({
    computerId: identity,
    credentials: () => { const { apiUrl, apiKey } = loadConfig(); return { apiUrl, apiKey }; },
    onBinding: value => { binding = value; },
    onDoctor: request => { void service.receiveDoctor(request).catch(() => console.error('[doctor] Capability recovery could not finish')); },
    onClient: (client) => {
      void service.receiveClient(client).catch(() => { console.error('[updater] Device release check failed'); });
    },
  });
  let timer: NodeJS.Timeout | undefined, stopped = false;
  const tick = () => {
    void service.poll().catch((error) => { console.error('[updater]', error instanceof Error ? error.message : 'Update check failed'); })
      .finally(() => { if (!stopped) timer = setTimeout(tick, config.pollSeconds * 1000); });
  };
  tick();
  return {
    async stop() {
      stopped = true; clearTimeout(timer);
      connection.stop();
      await service.stop();
      journal.close();
    },
  };
}
