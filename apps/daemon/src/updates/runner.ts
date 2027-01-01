import { writeFileSync, renameSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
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
import { InstallationStore, withInstallationStore } from './installationStore.js';
import { installationReferences } from './installationReferences.js';
import { retainInstallations } from './retention.js';
import { publishHandoverControl } from './handoverDiscovery.js';
import { createUpdateServiceLifetime } from './serviceLifetime.js';
import { createHandoverShutdown } from './handoverShutdown.js';
import { enableWindowsDesktopHandover } from './windowsDesktopHandover.js';

/** The bootstrap installer must prepare its initial slot before invoking this service. */
export function startUpdateService(configPath: string) {
  if (!isAbsolute(configPath)) throw new Error('Expected an absolute bootstrap configuration path');
  const config = readUpdateBootstrap(configPath);
  const identity = computerId(join(CONFIG_DIR, 'computer-id'));
  const journal = new UpdateJournal(join(config.directory, 'journal'), {
    version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel,
  });
  const runtimes = join(config.directory, 'runtimes');
  let installationLease: InstallationStore | undefined;
  const host = new ProcessRuntimeHost({
    launchJournal: journal,
    assertStopped: () => { const lease = new DaemonLease(CONFIG_DIR); lease.close(); },
    resolveRuntime: async (version) => {
      const policy = journal.read().policy;
      const release = (policy?.schema === 2 ? policy.daemons.find((entry) => entry.artifact.version === version)?.artifact : undefined)
        ?? (config.release.version === version ? config.release : undefined);
      if (!release) throw new Error('No trusted declaration for the selected daemon runtime');
      if (!installationLease) throw new Error('Runtime activation requires the installation lease');
      await installationLease.inspect(version);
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
    transaction: operation => withInstallationStore(runtimes, 'managed', async lease => {
      installationLease = lease;
      try { await operation(); } finally { installationLease = undefined; }
    }),
    prepare: async (release, signal) => {
      await prepareDaemonRuntime(release, runtimes, { npmCli: config.npmCli, signal, lease: installationLease });
    },
    maintain: async () => {
      if (!installationLease || !host.ready) return;
      const lease = installationLease;
      const report = await retainInstallations(lease, async () => {
        const state = journal.read();
        const pending = state.pending;
        return { healthy: host.ready && (!pending || pending.phase === 'staged'), active: lease.slot(state.current.version),
          rollback: state.previous ? lease.slot(state.previous.version) : undefined,
          references: [
            { path: lease.slot(config.release.version), reason: 'pinned updater bootstrap' },
            ...(pending ? [pending.previous.version, pending.release.version].map(version =>
              ({ path: lease.slot(version), reason: 'update in progress' })) : []),
            ...await installationReferences(runtimes, { configDirectory: CONFIG_DIR, extraFiles: [configPath] }),
          ] };
      });
      if (report.deleted.length || report.errors.length) console.error('[updater] Installation retention', JSON.stringify(report));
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
  const lifetime = createUpdateServiceLifetime({
    // Only the explicitly verified Windows Desktop startup enables this API.
    publishControl: () => publishHandoverControl(join(config.directory, 'handover-control'), handover),
    stopPolling: () => { stopped = true; clearTimeout(timer); },
    stopConnection: () => connection!.stop(),
    stopService: () => service.stop(),
    closeJournal: () => journal.close(),
  });
  const handover = createHandoverShutdown(service, lifetime.stop, () => {
    console.error('[updater] Helper-requested shutdown failed; inspect process ownership');
    process.exitCode = 1;
  });
  tick();
  void enableWindowsDesktopHandover(config, {
    platform: process.platform, arch: process.arch, home: homedir(), daemonDirectory: CONFIG_DIR,
    configPath, entry: process.argv[1], node: process.execPath, systemRoot: process.env.SystemRoot,
  }, lifetime.enableHandoverControl).catch(() => {
    console.error('[updater] Could not enable verified Windows Desktop handover');
  });
  return {
    prepareHandover: handover.prepareHandover,
    cancelHandover: handover.cancelHandover,
    enableHandoverControl: lifetime.enableHandoverControl,
    stop: lifetime.stop,
  };
}
