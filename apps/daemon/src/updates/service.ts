import { DAEMON_UPDATE_PROTOCOL, ComputerClientSchema, computerClientCompatibility,
  DoctorRelayRequestSchema, DOCTOR_SHELL_FEATURES, type DoctorRelayRequest, type DoctorProgress,
  type ComputerClient, type DeviceCompatibility, type DaemonRelease, type DaemonUpdateStatus } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import type { RuntimeHost } from './processHost.js';
import { verifyReleaseManifest } from './releases.js';
import { UpdateSupervisor } from './supervisor.js';

type DeferredInput = {
  binding: string;
  input: { kind: 'client'; value: ComputerClient } | { kind: 'doctor'; value: DoctorRelayRequest };
};

/** One serialized poll/activation loop. Device enrollment remains a separate authenticated input. */
export class UpdateService {
  private pending?: Promise<void>;
  private stopping = false;
  private controller = new AbortController();
  private stopped?: Promise<void>;
  private handover?: { id: string; prepared: Promise<void>; cancelling?: Promise<void>; resuming: boolean };
  private cancelledHandover?: { id: string; result: Promise<void> };
  private deferredInputs = new Map<string, DeferredInput>();
  private observed = new Map<string, ComputerClient>();
  private lastStatus?: DaemonUpdateStatus;
  constructor(private readonly options: {
    journal: UpdateJournal;
    host: RuntimeHost & { readonly hasProcess: boolean; readonly ready: boolean };
    keys: Readonly<Record<string, string>>;
    environment: () => Parameters<UpdateJournal['decision']>[0];
    fetchCatalog: (signal: AbortSignal) => Promise<string>;
    prepare: (release: DaemonRelease, signal: AbortSignal) => Promise<void>;
    transaction?: (operation: () => Promise<void>) => Promise<void>;
    maintain?: () => Promise<void>;
    now?: () => number;
    binding?: () => { accountId: string; computerId: string } | undefined;
    liveCapabilities?: () => { computerId: string; features: readonly string[] } | undefined;
    onStatus?: (status: DaemonUpdateStatus) => void;
  }) {
    const owner = options.journal.read().handover;
    // A fresh process must prove exit again; a saved owner is not a drain receipt.
    // Keep failed preparation parked until its owner explicitly cancels it.
    if (owner) void this.prepareHandover(owner.id).catch(() => {});
  }

  private repairs(): DoctorProgress[] {
    const binding = this.options.binding?.();
    return binding ? this.options.journal.read().doctor.filter(entry =>
      entry.accountId === binding.accountId && entry.computerId === binding.computerId) : [];
  }

  doctorStates(): DoctorProgress[] { return this.repairs(); }

  private environment() {
    return { ...this.options.environment(), ...(this.repairs().some(entry => entry.phase !== 'needs_action')
      ? { requiredFeatures: DOCTOR_SHELL_FEATURES } : {}) };
  }

  receiveDoctor(input: DoctorRelayRequest): Promise<void> {
    if (this.stopping) return Promise.resolve();
    const request = DoctorRelayRequestSchema.parse(input), binding = this.options.binding?.();
    if (!binding || request.accountId !== binding.accountId || request.computerId !== binding.computerId)
      return Promise.reject(new Error('Repair does not match this paired computer'));
    if (this.handover && !this.handover.resuming)
      return this.deferInput(`doctor:${request.id}`, { kind: 'doctor', value: request });
    // Enrollment uses the same authenticated build report as normal update checks.
    if (this.observed.size >= 256 && !this.observed.has(JSON.stringify({ deviceId: request.deviceId, releaseId: request.releaseId })))
      return Promise.reject(new Error('Too many observed device releases'));
    const old = this.options.journal.read().doctor.find(entry => entry.id === request.id);
    this.options.journal.saveDoctor({ ...request, phase: old?.phase ?? 'preparing', ...(old?.problem ? { problem: old.problem } : {}) });
    this.observed.set(JSON.stringify({ deviceId: request.deviceId, releaseId: request.releaseId }),
      { deviceId: request.deviceId, releaseId: request.releaseId });
    this.enrollKnownClients();
    const state = this.options.journal.read();
    if (state.policy?.schema !== 2 || !state.policy.clients.some(entry => entry.id === request.releaseId && entry.supported) ||
      !state.clients.some(entry => entry.deviceId === request.deviceId && entry.releaseId === request.releaseId)) {
      this.options.journal.saveDoctor({ ...request, phase: 'needs_action', problem: 'unknown_client' });
      if (this.lastStatus) this.emit(this.lastStatus);
      return Promise.resolve();
    }
    if (old?.phase === 'ready') {
      if (this.lastStatus) this.emit(this.lastStatus);
      return Promise.resolve();
    }
    // New signed metadata or restored permissions can resolve a previous blocker.
    // Recheck the same immutable intent; never require a replacement command ID.
    if (old?.phase === 'needs_action') this.options.journal.saveDoctor({ ...request, phase: 'preparing' });
    return this.pending ? this.pending.catch(() => {}).then(() => this.poll()) : this.poll();
  }

  private progress(status: DaemonUpdateStatus) {
    const state = this.options.journal.read();
    for (const repair of this.repairs().filter(entry => entry.phase !== 'needs_action' || status.phase === 'rolled_back')) {
      let phase: DoctorProgress['phase'] = 'preparing', problem: DoctorProgress['problem'];
      if (['waiting_for_work', 'restarting', 'verifying'].includes(status.phase))
        phase = status.phase as DoctorProgress['phase'];
      else if (status.phase === 'rolled_back') { phase = 'needs_action'; problem = 'startup'; }
      else if (status.phase === 'blocked') { phase = status.problem === 'network' ? 'preparing' : 'needs_action'; problem = status.problem === 'verification' ? 'verification' : status.problem === 'network' ? 'network' : 'no_release'; }
      else if (status.phase === 'current') {
        const device = state.policy?.schema === 2 ? computerClientCompatibility(state.policy, state.current.version, state.clients)
          .find(entry => entry.deviceId === repair.deviceId && entry.releaseId === repair.releaseId) : undefined;
        const declared = state.policy?.schema === 2 && state.policy.daemons.find(entry => entry.artifact.version === state.current.version);
        const live = this.options.liveCapabilities?.();
        if (device?.state !== 'ready') { phase = 'needs_action'; problem = 'unknown_client'; }
        else if (!declared || !DOCTOR_SHELL_FEATURES.every(feature => declared.features.includes(feature))) { phase = 'needs_action'; problem = 'no_release'; }
        else if (!live || live.computerId !== repair.computerId || !DOCTOR_SHELL_FEATURES.every(feature => live.features.includes(feature))) { phase = 'needs_action'; problem = 'live_capability'; }
        else phase = 'ready';
      }
      this.options.journal.saveDoctor({ ...repair, phase, problem });
    }
  }

  private emit = (status: DaemonUpdateStatus) => {
    this.progress(status);
    this.lastStatus = status;
    try { this.options.onStatus?.(status); } catch {}
  };

  /** The independent authenticated relay supplies these reports, never the AI room. */
  receiveClient(report: ComputerClient): Promise<void> {
    if (this.stopping) return Promise.resolve();
    const client = ComputerClientSchema.parse(report);
    const key = JSON.stringify(client);
    if (this.handover && !this.handover.resuming)
      return this.deferInput(`client:${key}`, { kind: 'client', value: client });
    if (this.observed.has(key)) return Promise.resolve();
    if (this.observed.size >= 256) throw new Error('Too many observed device releases');
    this.observed.set(key, client);
    this.enrollKnownClients();
    if (this.lastStatus) this.emit(this.lastStatus);
    // A report arriving during download/startup must get another selection pass,
    // including when it invalidated the in-flight candidate.
    return this.pending ? this.pending.catch(() => {}).then(() => this.poll()) : this.poll();
  }

  private inputBinding(): string | undefined {
    const binding = this.options.binding?.();
    return binding ? JSON.stringify([binding.accountId, binding.computerId]) : undefined;
  }

  private deferInput(key: string, input: DeferredInput['input']): Promise<void> {
    const binding = this.inputBinding(), previous = this.deferredInputs.get(key);
    if (!binding) return Promise.reject(new Error('Cannot retain an update report without an authenticated pairing'));
    if (previous && previous.binding === binding && JSON.stringify(previous.input) !== JSON.stringify(input))
      return Promise.reject(new Error('Deferred repair ID belongs to a different request'));
    if (!previous && this.deferredInputs.size >= 256)
      return Promise.reject(new Error('Too many deferred update reports'));
    this.deferredInputs.set(key, { binding, input });
    // Keep the rejection contract: receipt is not confirmation of enrollment or
    // repair, and a replaced supervisor still needs the client's normal replay.
    return Promise.reject(new Error('Supervisor handover owns update admission; report retained for cancellation'));
  }

  private async replayDeferredInputs(): Promise<void> {
    const inputs = [...this.deferredInputs.values()];
    this.deferredInputs.clear();
    for (const { binding, input } of inputs) {
      if (this.stopping) return;
      // Never carry a report into another account after credential rotation.
      if (binding !== this.inputBinding()) continue;
      try {
        if (input.kind === 'client') await this.receiveClient(input.value);
        else await this.receiveDoctor(input.value);
      } catch { console.error('[updater] Deferred report needs a fresh client retry'); }
    }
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
    try { required = journal.decision(this.environment(), this.options.now?.()).required; } catch {}
    this.emit({ protocol: DAEMON_UPDATE_PROTOCOL, installedVersion: journal.read().current.version,
      phase, required, ...(problem ? { problem } : {}), ...(target ? { targetVersion: target } : {}) });
  }

  /** Repeated poll requests share the same transaction instead of queuing stale work. */
  poll(): Promise<void> {
    if (this.handover) return Promise.resolve();
    return this.runPoll();
  }

  private runPoll(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.pending) return this.pending;
    const operation = async () => {
      try { await this.cycle(); }
      finally {
        // Retention must never roll back a healthy runtime or hide an update failure.
        try { await this.options.maintain?.(); }
        catch { console.error('[updater] Installation cleanup failed; see the installation maintenance report'); }
      }
    };
    // Publish ownership before transaction/status callbacks can request handover.
    return this.pending = Promise.resolve().then(() => this.options.transaction ? this.options.transaction(operation) : operation())
      .finally(() => { this.pending = undefined; });
  }

  private async cycle(): Promise<void> {
    const { journal, host, keys, now, prepare } = this.options;
    const environment = () => this.environment();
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
    if (this.parkRequested()) return;
    const verifiedEnvironment = environment();
    let booting = false;
    const supervisor = new UpdateSupervisor(journal, host, { environment: verifiedEnvironment, now,
      // Boot establishes the existing runtime, not the outcome of a pending
      // repair. Selection below may still install the required capabilities.
      onStatus: status => this.emit(booting && (status.phase === 'current' || (status.phase === 'blocked' && !status.problem))
        ? { ...status, phase: 'checking' } : status),
      verifyCandidate: () => {
        if (!verifiedEnvironment.requiredFeatures?.length) return;
        const live = this.options.liveCapabilities?.(), binding = this.options.binding?.();
        if (!live || !binding || live.computerId !== binding.computerId || !DOCTOR_SHELL_FEATURES.every(feature => live.features.includes(feature)))
          throw new Error('Candidate did not prove live capability and computer identity');
      },
    });
    if (!host.ready || (journal.read().pending && journal.read().pending!.phase !== 'staged')) {
      booting = true;
      try { await supervisor.boot(); } finally { booting = false; }
    }
    if (this.parkRequested()) return;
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
      if (this.parkRequested()) return;
      journal.recordStaged(decision.target, environment(), now?.());
      await supervisor.activateStaged();
    } catch (error) {
      await draining;
      this.status('blocked');
      throw error;
    }
  }

  private parkRequested(): boolean {
    return this.stopping || !!(this.handover && !this.handover.resuming);
  }

  /** In-process boundary for a future independent helper, not a remote command.
   * A successful reply proves child exit; no timer may resume a parked service.
   * The caller must use a fresh UUID for each attempt and explicitly cancel a
   * failed replacement before normal polling can resume.
   */
  prepareHandover(id: string): Promise<void> {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      return Promise.reject(new Error('Handover requires a UUID'));
    if (this.stopping) return Promise.reject(new Error('Update service is stopping'));
    if (this.handover) {
      if (this.handover.id !== id || this.handover.cancelling)
        return Promise.reject(new Error('Another handover transition owns the service'));
      return this.handover.prepared;
    }
    if (this.cancelledHandover?.id === id) return Promise.reject(new Error('Handover was already cancelled'));
    try { this.options.journal.claimHandover(id); }
    catch (error) { return Promise.reject(error); }
    const pending = this.pending;
    // Install ownership synchronously, before abort handlers or subsequent polls.
    const handover = this.handover = { id, prepared: Promise.resolve(), resuming: false };
    handover.prepared = (async () => {
      await pending?.catch(() => {});
      const drain = async () => {
        if (this.options.host.ready) await this.options.host.quiesce();
        await this.options.host.stop();
      };
      if (this.options.transaction) await this.options.transaction(drain);
      else await drain();
    })();
    this.controller.abort();
    return handover.prepared;
  }

  /** Replays a lost cancel reply without disturbing a newer handover owner. */
  cancelHandover(id: string): Promise<void> {
    if (this.cancelledHandover?.id === id) return this.cancelledHandover.result;
    let receipt: ReturnType<UpdateJournal['handoverCancellation']>;
    try { receipt = this.options.journal.handoverCancellation(id); }
    catch (error) { return Promise.reject(error); }
    // A durable successful reply is historical: replay it without touching a
    // newer owner, polling, admission or the current runtime.
    if (receipt === 'complete') return Promise.resolve();
    if (!this.handover && receipt === 'released') {
      // A crash after durable release but before successful recovery leaves an
      // uncertain cancellation. Explicit retry must run normal policy recovery;
      // the release receipt alone cannot claim successful admission.
      this.handover = { id, prepared: Promise.resolve(), resuming: false };
    }
    const handover = this.handover;
    if (!handover || handover.id !== id) return Promise.reject(new Error('Handover owner does not match'));
    if (handover.cancelling) return handover.cancelling;
    return handover.cancelling = (async () => {
      // Even failed drain/exit needs the normal recovery path, never a blind resume.
      await handover.prepared.catch(() => {});
      if (this.stopping) throw new Error('Update service is stopping');
      try { if (receipt !== 'released') this.options.journal.releaseHandover(id); }
      catch (error) {
        // Nothing resumed. Retain ownership and let the caller retry a failed
        // durable cancellation without reusing a successful drain as admission.
        handover.cancelling = undefined;
        throw error;
      }
      this.controller = new AbortController();
      handover.resuming = true;
      try {
        // Apply compatibility constraints before the recovery poll can boot or
        // resume the daemon. poll() stays parked until this batch is enrolled.
        this.status('checking');
        await this.replayDeferredInputs();
        await this.runPoll();
        if (this.stopping) throw new Error('Update service stopped during handover recovery');
        this.options.journal.completeHandoverCancellation(id);
      }
      finally {
        // A failed catalog fetch returns ownership to ordinary retry/policy logic.
        this.cancelledHandover = { id, result: handover.cancelling! };
        this.handover = undefined;
      }
    })();
  }

  /** Abort preparation, finish any activation, then drain and prove child exit. */
  stop(): Promise<void> {
    if (this.stopped) return this.stopped;
    this.stopping = true;
    this.deferredInputs.clear();
    this.controller.abort();
    return this.stopped = (async () => {
      await (this.handover?.cancelling ?? this.handover?.prepared)?.catch(() => {});
      await this.pending?.catch(() => {});
      if (this.options.host.ready) await this.options.host.quiesce();
      await this.options.host.stop();
    })();
  }
}
