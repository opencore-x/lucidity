import { DAEMON_UPDATE_PROTOCOL, type DaemonRelease, type DaemonUpdateStatus } from '@lucidity/shared';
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

  private status(phase: DaemonUpdateStatus['phase'], problem?: DaemonUpdateStatus['problem'], target?: string) {
    const { journal } = this.options;
    let required = !journal.allowNewWork();
    try { required = journal.decision(this.options.environment(), this.options.now?.()).required; } catch {}
    try { this.options.onStatus?.({ protocol: DAEMON_UPDATE_PROTOCOL, installedVersion: journal.read().current.version,
      phase, required, ...(problem ? { problem } : {}), ...(target ? { targetVersion: target } : {}) }); } catch {}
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
      accepted = true;
    } catch (error) { policyError = error; }
    if (this.stopping) return;
    const supervisor = new UpdateSupervisor(journal, host, { environment: environment(), now, onStatus: this.options.onStatus });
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
