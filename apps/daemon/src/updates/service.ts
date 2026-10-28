import { DAEMON_UPDATE_PROTOCOL, ComputerClientSchema, computerClientCompatibility,
  type ComputerClient, type DeviceCompatibility, type DaemonRelease, type DaemonUpdateStatus } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import type { RuntimeHost } from './processHost.js';
import { verifyReleaseManifest } from './releases.js';
import { UpdateSupervisor } from './supervisor.js';

/** One serialized poll/activation loop. Device enrollment remains a separate authenticated input. */
export class UpdateService {
  private pending?: Promise<void>;
  private stopping = false;
  private controller = new AbortController();
  private stopped?: Promise<void>;
  private observed = new Map<string, ComputerClient>();
  private lastStatus?: DaemonUpdateStatus;
  constructor(private readonly options: {
    journal: UpdateJournal;
    host: RuntimeHost & { readonly hasProcess: boolean; readonly ready: boolean };
    keys: Readonly<Record<string, string>>;
    environment: () => Parameters<UpdateJournal['decision']>[0];
    fetchCatalog: (signal: AbortSignal) => Promise<string>;
    prepare: (release: DaemonRelease, signal: AbortSignal) => Promise<void>;
    now?: () => number;
    onStatus?: (status: DaemonUpdateStatus) => void;
  }) {}

  private emit = (status: DaemonUpdateStatus) => {
    this.lastStatus = status;
    try { this.options.onStatus?.(status); } catch {}
  };

  /** The independent authenticated relay supplies these reports, never the AI room. */
  receiveClient(report: ComputerClient): Promise<void> {
    if (this.stopping) return Promise.resolve();
    const client = ComputerClientSchema.parse(report);
    const key = JSON.stringify(client);
    if (this.observed.has(key)) return Promise.resolve();
    if (this.observed.size >= 256) throw new Error('Too many observed device releases');
    this.observed.set(key, client);
    this.enrollKnownClients();
    if (this.lastStatus) this.emit(this.lastStatus);
    // A report arriving during download/startup must get another selection pass,
    // including when it invalidated the in-flight candidate.
    return this.pending ? this.pending.catch(() => {}).then(() => this.poll()) : this.poll();
  }

  private enrollKnownClients() {
    const { journal } = this.options, state = journal.read();
    if (state.policy?.schema !== 2) return;
    const releases = state.policy.clients;
    for (const report of this.observed.values()) {
      const release = releases.find((entry) => entry.id === report.releaseId);
      const enrolled = journal.read().clients.find((entry) => entry.deviceId === report.deviceId);
      const previous = enrolled && releases.find((entry) => entry.id === enrolled.releaseId);
      if (release && (!previous || previous.platform === release.platform)) journal.recordClient(report);
    }
  }

  deviceStates(): DeviceCompatibility[] {
    const { journal } = this.options, state = journal.read();
    const clients = [...this.observed.values()];
    if (state.policy?.schema !== 2) return clients.map((client) => ({ ...client, state: 'unknown_release', protocol: null }));
    return computerClientCompatibility(state.policy, state.current.version, clients).map((device) => {
      if (device.state !== 'ready') return device;
      if (!state.clients.some((entry) => entry.deviceId === device.deviceId && entry.releaseId === device.releaseId))
        return { ...device, state: 'update_app', protocol: null };
      return journal.allowNewWork(device) ? device : { ...device, state: 'update_computer', protocol: null };
    });
  }

  private status(phase: DaemonUpdateStatus['phase'], problem?: DaemonUpdateStatus['problem'], target?: string) {
    const { journal } = this.options;
    let required = !journal.allowNewWork();
    try { required = journal.decision(this.options.environment(), this.options.now?.()).required; } catch {}
    this.emit({ protocol: DAEMON_UPDATE_PROTOCOL, installedVersion: journal.read().current.version,
      phase, required, ...(problem ? { problem } : {}), ...(target ? { targetVersion: target } : {}) });
  }

  /** Repeated poll requests share the same transaction instead of queuing stale work. */
  poll(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.pending) return this.pending;
    return this.pending = this.cycle().finally(() => { this.pending = undefined; });
  }

  private async cycle(): Promise<void> {
    const { journal, host, keys, environment, now, prepare } = this.options;
    this.status('checking');
    let policyError: unknown;
    let fetched = false;
    let accepted = false;
    try {
      const raw = await this.options.fetchCatalog(this.controller.signal);
      fetched = true;
      // New managed installations require the coordinated, immutable catalog.
      const verified = verifyReleaseManifest(raw, { keys, channel: journal.read().channel, now: now?.() });
      if (verified.manifest.schema !== 2) throw new Error('Managed service requires a version-2 release catalog');
      journal.acceptManifest(raw, keys, now?.());
      this.enrollKnownClients();
      accepted = true;
    } catch (error) { policyError = error; }
    if (this.stopping) return;
    const supervisor = new UpdateSupervisor(journal, host, { environment: environment(), now, onStatus: this.emit });
    if (!host.ready || (journal.read().pending && journal.read().pending!.phase !== 'staged')) await supervisor.boot();
    if (this.stopping) return;
    if (journal.read().pending?.phase === 'staged') journal.discardStaged();

    // Apply cached mandatory restrictions even when fetching or verification failed.
    const blocked = !journal.allowNewWork();
    const draining = blocked ? host.quiesce().then(() => undefined, (error: unknown) => error) : undefined;
    if (!accepted) {
      const drainError = await draining;
      this.status('blocked', fetched ? 'verification' : 'network');
      throw drainError ?? policyError ?? new Error('Release catalog unavailable');
    }
    try {
      const decision = journal.decision(environment(), now?.());
      if (decision.action !== 'stage' || !decision.target) {
        const drainError = await draining;
        if (drainError) throw drainError;
        if (!blocked) await host.resume();
        this.status(blocked || decision.action === 'blocked' ? 'blocked' : 'current');
        return;
      }
      this.status('downloading', undefined, decision.target.version);
      // Required updates close new admission immediately, while download and active
      // work drain concurrently. Ordinary downloads leave the current daemon working.
      await prepare(decision.target, this.controller.signal);
      const drainError = await draining;
      if (drainError) throw drainError;
      if (this.stopping) return;
      journal.recordStaged(decision.target, environment(), now?.());
      await supervisor.activateStaged();
    } catch (error) {
      await draining;
      this.status('blocked');
      throw error;
    }
  }

  /** Abort preparation, finish any activation, then drain and prove child exit. */
  stop(): Promise<void> {
    if (this.stopped) return this.stopped;
    this.stopping = true;
    this.controller.abort();
    return this.stopped = (async () => {
      await this.pending?.catch(() => {});
      if (this.options.host.ready) await this.options.host.quiesce();
      await this.options.host.stop();
    })();
  }
}
