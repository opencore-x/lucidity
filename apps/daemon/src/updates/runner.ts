import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createPublicKey } from 'node:crypto';
import { z } from 'zod';
import { DaemonReleaseSchema, DaemonUpdateChannelSchema, DAEMON_UPDATE_PROTOCOL } from '@lucidity/shared';
import { CONFIG_DIR, loadConfig } from '../config.js';
import { computerId } from '../room/computer.js';
import { DaemonLease } from '../daemonLease.js';
import { UpdateJournal } from './journal.js';
import { ProcessRuntimeHost } from './processHost.js';
import { prepareDaemonRuntime, preparedDaemonRuntime } from './installer.js';
import { daemonRolloutBucket } from './releases.js';
import { fetchReleaseCatalog, releaseFeedUrl } from './feed.js';
import { UpdateService } from './service.js';
import { connectUpdateControl } from './connection.js';

const absolutePath = z.string().min(1).refine((value) => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute path');
export const UpdateBootstrapSchema = z.object({
  schema: z.literal(1),
  directory: absolutePath,
  npmCli: absolutePath,
  channel: DaemonUpdateChannelSchema,
  feedUrl: z.string().max(2000).refine((value) => { try { releaseFeedUrl(value); return true; } catch { return false; } }),
  keys: z.record(z.string().min(1).max(100), z.string().max(4096)).refine((keys) => {
    try { return Object.keys(keys).length > 0 && Object.values(keys).every((key) =>
      /^-----BEGIN PUBLIC KEY-----\s/.test(key) && createPublicKey(key).asymmetricKeyType === 'ed25519'); }
    catch { return false; }
  }, 'Expected bootstrap-trusted Ed25519 public keys'),
  release: DaemonReleaseSchema,
  pollSeconds: z.number().int().min(30).max(86400).default(300),
}).strict();

/** The bootstrap installer must prepare its initial slot before invoking this service. */
export function startUpdateService(configPath: string) {
  if (!isAbsolute(configPath)) throw new Error('Expected an absolute bootstrap configuration path');
  const config = UpdateBootstrapSchema.parse(JSON.parse(readFileSync(configPath, 'utf8')));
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
  let connection: ReturnType<typeof connectUpdateControl> | undefined;
  const service = new UpdateService({
    journal, host, keys: config.keys,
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
      } finally { connection?.publish({ type: 'update_status', protocol: DAEMON_UPDATE_PROTOCOL, status, devices: service.deviceStates() }); }
    },
  });
  connection = connectUpdateControl({
    computerId: identity,
    credentials: () => { const { apiUrl, apiKey } = loadConfig(); return { apiUrl, apiKey }; },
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
