// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DaemonUpdatePolicySchema, DaemonReleaseSchema, DaemonUpdateChannelSchema, DaemonVersionSchema,
  daemonVersionSupported, decideDaemonUpdate, type DaemonInstallation, type DaemonRelease,
  ComputerClientSchema, catalogDaemonSupported, computerClientCompatibility, selectDaemonRelease, assertCatalogEvolution,
  type ComputerClient, type CoordinatedUpdateDecision,
  type ReleaseCatalog, DoctorProgressSchema, type DoctorProgress,
} from '@lucidity/shared';
import { DaemonLease } from '../daemonLease.js';
import { ManifestCheckpointSchema, verifyReleaseManifest } from './releases.js';

const InstalledSchema = z.object({ version: DaemonVersionSchema, stateEpoch: z.number().int().nonnegative() }).strict();
const JournalSchema = z.object({
  schema: z.literal(1),
  channel: DaemonUpdateChannelSchema,
  current: InstalledSchema,
  previous: InstalledSchema.nullable(),
  policy: DaemonUpdatePolicySchema.nullable(),
  clients: z.array(ComputerClientSchema).max(256).default([]),
  checkpoint: ManifestCheckpointSchema.nullable(),
  doctor: z.array(DoctorProgressSchema).max(256).default([]),
  failedVersions: z.array(DaemonVersionSchema),
  lastFailure: z.enum(['startup', 'recovery']).nullable(),
  // Present only while replacement owns admission. Older strict readers refuse
  // this state instead of silently booting through an unfinished handover.
  handover: z.object({ id: z.string().uuid() }).strict().optional(),
  pending: z.object({
    previous: InstalledSchema,
    release: DaemonReleaseSchema,
    phase: z.enum(['staged', 'activating', 'verifying', 'rolling_back', 'recovering', 'recovery_required']),
  }).strict().nullable(),
}).strict().refine((value) => (value.policy === null && value.checkpoint === null) ||
  (value.policy?.sequence === value.checkpoint?.sequence && value.policy?.channel === value.channel),
{ message: 'Release policy and checkpoint must agree' });
export type UpdateJournalState = z.infer<typeof JournalSchema>;
type InstallationEnvironment = Omit<DaemonInstallation, 'version' | 'stateEpoch' | 'channel' | 'failedVersions'> & { requiredFeatures?: readonly string[] };

function latestClients(policy: ReleaseCatalog, clients: ComputerClient[]): ComputerClient[] {
  const latest = new Map<string, ComputerClient>();
  for (const client of clients) {
    const release = policy.clients.find((entry) => entry.id === client.releaseId);
    if (!release) throw new Error('Unknown mobile release; refresh the compatibility catalog');
    const previous = latest.get(client.deviceId);
    const oldRelease = previous && policy.clients.find((entry) => entry.id === previous.releaseId)!;
    if (oldRelease && oldRelease.platform !== release.platform) throw new Error('Device platform cannot change');
    if (!oldRelease || release.generation > oldRelease.generation) latest.set(client.deviceId, client);
  }
  return [...latest.values()];
}

/**
 * Durable transaction journal only. The supervisor must close admissions and await
 * all active work before beginActivation(), and confirm process death before switching.
 * No constructor or journal transition starts, stops or installs a daemon.
 */
export class UpdateJournal {
  private db: InstanceType<typeof DatabaseSync>;
  private lease: DaemonLease;
  private closed = false;

  constructor(directory: string, bootstrap: { version: string; stateEpoch: number; channel: DaemonInstallation['channel'] }) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.lease = new DaemonLease(join(directory, 'owner'));
    const path = join(directory, 'updates.sqlite');
    try {
      this.db = new DatabaseSync(path);
      chmodSync(path, 0o600);
      this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);');
      // Keep replay receipts outside the versioned state document. Completed
      // cancellation must remain recognizable after supervisor restart, without
      // adding fields that prevent a previous bootstrap reading normal state.
      this.db.exec("CREATE TABLE IF NOT EXISTS handover_cancellations (id TEXT PRIMARY KEY, phase TEXT NOT NULL CHECK(phase IN ('released','complete')));");
      this.db.exec('CREATE TABLE IF NOT EXISTS daemon_launch (slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT NOT NULL, pid INTEGER CHECK(pid > 0));');
      if (!this.db.prepare('SELECT id FROM journal WHERE id=1').get()) {
        this.write({ schema: 1, channel: bootstrap.channel, current: { version: bootstrap.version, stateEpoch: bootstrap.stateEpoch },
          previous: null, policy: null, clients: [], doctor: [], checkpoint: null, failedVersions: [], lastFailure: null, pending: null });
      }
      const state = this.read();
      if (state.channel !== bootstrap.channel) throw new Error('Changing the installed update channel requires explicit migration');
      if (state.policy?.schema === 2) {
        const clients = latestClients(state.policy, state.clients);
        if (clients.length !== state.clients.length) this.write({ ...state, clients });
      }
    } catch (error) {
      this.db?.close();
      this.lease.close();
      throw error;
    }
  }

  read(): UpdateJournalState {
    const row = this.db.prepare('SELECT value FROM journal WHERE id=1').get() as { value: string };
    return JournalSchema.parse(JSON.parse(row.value));
  }

  /** Missing receipts do not establish coverage for older supervisors. This only
   * checks launches reserved through this journal, while its owner lease is held. */
  assertChildExited(): void {
    const raw = this.db.prepare('SELECT id, pid FROM daemon_launch WHERE slot=1').get();
    if (!raw) return;
    const row = z.object({ id: z.string().uuid(), pid: z.number().int().positive().nullable() }).strict().parse(raw);
    if (row.pid === null) throw Error('Daemon launch outcome is unknown; process-exit inspection is required');
    try { process.kill(row.pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      this.completeChildLaunch(row.id);
      return;
    }
    // PID reuse also blocks. Permission errors and other uncertain probes never
    // become evidence of death, and this check never signals a process to stop.
    throw Error('Recorded daemon process still exists; refusing another launch');
  }

  reserveChildLaunch(id: string): void {
    z.string().uuid().parse(id);
    this.db.prepare('INSERT INTO daemon_launch(slot,id,pid) VALUES(1,?,NULL)').run(id);
  }

  recordChildProcess(id: string, pid: number): void {
    z.string().uuid().parse(id);
    z.number().int().positive().parse(pid);
    const result = this.db.prepare('UPDATE daemon_launch SET pid=? WHERE slot=1 AND id=? AND pid IS NULL').run(pid, id);
    if (result.changes !== 1) throw Error('Daemon launch receipt does not match');
  }

  completeChildLaunch(id: string): void {
    z.string().uuid().parse(id);
    const result = this.db.prepare('DELETE FROM daemon_launch WHERE slot=1 AND id=?').run(id);
    if (result.changes !== 1) throw Error('Daemon launch receipt does not match');
  }

  private write(state: UpdateJournalState): void {
    const value = JSON.stringify(JournalSchema.parse(state));
    this.db.prepare('INSERT INTO journal(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(value);
  }

  claimHandover(id: string): void {
    z.string().uuid().parse(id);
    if (this.handoverCancellation(id)) throw new Error('Handover was already cancelled');
    const state = this.read();
    if (state.handover) {
      if (state.handover.id !== id) throw new Error('Another handover owns the update journal');
      return;
    }
    this.write({ ...state, handover: { id } });
  }

  /** Persist explicit cancellation before any recovery path can admit work. */
  releaseHandover(id: string): void {
    const { handover, ...state } = this.read();
    if (!handover || handover.id !== id) throw new Error('Handover journal owner does not match');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("INSERT INTO handover_cancellations(id,phase) VALUES(?,'released')").run(id);
      this.write(state);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  /** Released means recovery may have admitted work, not that it succeeded.
   * Retain every UUID so stale prepare/cancel requests cannot execute again. */
  handoverCancellation(id: string): 'released' | 'complete' | undefined {
    z.string().uuid().parse(id);
    const row = this.db.prepare('SELECT phase FROM handover_cancellations WHERE id=?').get(id) as { phase: unknown } | undefined;
    return row && z.enum(['released', 'complete']).parse(row.phase);
  }

  completeHandoverCancellation(id: string): void {
    if (!this.handoverCancellation(id) || this.read().handover)
      throw new Error('Handover cancellation has not released ownership');
    this.db.prepare("UPDATE handover_cancellations SET phase='complete' WHERE id=?").run(id);
  }

  acceptManifest(raw: string, keys: Readonly<Record<string, string>>, now = Date.now()): void {
    const state = this.read();
    const accepted = verifyReleaseManifest(raw, { keys, channel: state.channel, checkpoint: state.checkpoint ?? undefined, now });
    if (state.policy?.schema === 2) {
      if (accepted.manifest.schema !== 2) throw new Error('Cannot downgrade the compatibility catalog');
      assertCatalogEvolution(state.policy, accepted.manifest);
    }
    // One SQLite write commits both the replay protection and the enforced minimum.
    this.write({ ...state, policy: accepted.manifest, checkpoint: accepted.checkpoint });
  }

  saveDoctor(input: DoctorProgress): void {
    const repair = DoctorProgressSchema.parse(input), state = this.read();
    const old = state.doctor.find(entry => entry.id === repair.id);
    if (old && ['accountId', 'computerId', 'deviceId', 'releaseId', 'capability'].some(key =>
      old[key as keyof DoctorProgress] !== repair[key as keyof DoctorProgress]))
      throw new Error('Repair ID belongs to a different request');
    const doctor = state.doctor.filter(entry => entry.id !== repair.id);
    if (doctor.length >= 256) throw new Error('Too many saved repair requests');
    this.write({ ...state, doctor: [...doctor, repair] });
  }

  /** Reports must come from the authenticated account's device, never a caller-selected account. */
  recordClient(report: ComputerClient): boolean {
    const device = ComputerClientSchema.parse(report);
    const state = this.read();
    const policy = state.policy;
    if (policy?.schema !== 2 || !policy.clients.some((client) => client.id === device.releaseId))
      throw new Error('Unknown mobile release; refresh the compatibility catalog');
    const clients = latestClients(policy, [...state.clients, device]);
    if (JSON.stringify(clients) === JSON.stringify(state.clients)) return false;
    // One latest generation per installation. Other sleeping devices still constrain selection.
    this.write({ ...state, clients });
    return true;
  }

  /** Explicit device removal only. Disconnect, sleep and socket takeover must not call this. */
  forgetClient(deviceId: string): void {
    const state = this.read();
    this.write({ ...state, clients: state.clients.filter((device) => device.deviceId !== deviceId) });
  }

  decision(environment: InstallationEnvironment, now = Date.now()): CoordinatedUpdateDecision {
    const state = this.read();
    if (!Number.isFinite(now) || !state.policy || Date.parse(state.policy.expiresAt) <= now) throw new Error('A fresh verified release policy is required');
    const installed = { ...environment, ...state.current, channel: state.channel, failedVersions: state.failedVersions };
    if (state.policy.schema === 2) return selectDaemonRelease(state.policy, installed, state.clients, environment.requiredFeatures);
    const decision = decideDaemonUpdate(state.policy, installed);
    return { ...decision, devices: [], target: decision.action === 'stage' ? state.policy.release : null };
  }

  /** Expiry or network failure never lifts a previously known mandatory block. */
  allowNewWork(device?: ComputerClient): boolean {
    const state = this.read();
    if (state.pending && state.pending.phase !== 'staged') return false;
    if (state.policy?.schema === 2) {
      if (!catalogDaemonSupported(state.policy, state.current.version)) return false;
      if (device) return state.clients.some((client) => client.deviceId === device.deviceId && client.releaseId === device.releaseId) &&
        computerClientCompatibility(state.policy, state.current.version, [device])[0]?.state === 'ready';
      return true;
    }
    return !state.policy || daemonVersionSupported(state.current.version, state.policy);
  }

  /** Record only after an isolated installation has been prepared and verified. */
  recordStaged(prepared: DaemonRelease, environment: InstallationEnvironment, now = Date.now()): void {
    const state = this.read();
    if (state.pending) throw new Error('Another update transaction is pending');
    const decision = this.decision(environment, now);
    if (decision.action !== 'stage' || !decision.target) throw new Error('Release is not eligible for installation');
    if (JSON.stringify(DaemonReleaseSchema.parse(prepared)) !== JSON.stringify(decision.target))
      throw new Error('Prepared release differs from current policy');
    this.write({ ...state, pending: { previous: state.current, release: decision.target, phase: 'staged' } });
  }

  /** The caller has closed admission and drained active work; persist before stopping it. */
  beginActivation(environment: InstallationEnvironment, now = Date.now()): void {
    const state = this.read();
    if (state.pending?.phase !== 'staged') throw new Error('No staged update');
    const decision = this.decision(environment, now);
    if (decision.action !== 'stage' || JSON.stringify(decision.target) !== JSON.stringify(state.pending.release))
      throw new Error('Staged release is no longer eligible');
    this.write({ ...state, pending: { ...state.pending, phase: 'activating' } });
  }

  /** Call only after the previous process is confirmed stopped; start the candidate paused. */
  selectCandidate(): void {
    const state = this.read();
    if (state.pending?.phase !== 'activating') throw new Error('Activation has not begun');
    this.write({ ...state, current: { version: state.pending.release.version, stateEpoch: state.pending.release.stateEpoch },
      pending: { ...state.pending, phase: 'verifying' } });
  }

  /** Readiness must prove this version's process and authenticated relay, before admission. */
  commitHealthy(version: string): void {
    const state = this.read();
    if (state.pending?.phase !== 'verifying' || version !== state.current.version) throw new Error('Candidate readiness does not match this transaction');
    if (state.policy?.schema === 1 && !daemonVersionSupported(version, state.policy))
      throw new Error('Candidate no longer satisfies release policy');
    if (state.policy?.schema === 2 && (!catalogDaemonSupported(state.policy, version) ||
      computerClientCompatibility(state.policy, version, state.clients).some((device) => ['unknown_release', 'update_computer'].includes(device.state))))
      throw new Error('Candidate no longer satisfies enrolled device compatibility');
    this.write({ ...state, previous: state.pending.previous, pending: null, lastFailure: null });
  }

  /** Recovery after a crash is conservative; never rerun an unproven candidate. */
  recoveryAction(): 'none' | 'discard_staged' | 'rollback' | 'manual_recovery' {
    const pending = this.read().pending;
    if (!pending) return 'none';
    if (pending.phase === 'staged') return 'discard_staged';
    if (pending.phase === 'recovery_required') return 'manual_recovery';
    return 'rollback';
  }

  discardStaged(): void {
    const state = this.read();
    if (state.pending?.phase !== 'staged') throw new Error('Cannot discard an activated release');
    this.write({ ...state, pending: null });
  }

  /** Persist before stopping any candidate process. This operation is restart-safe. */
  beginRollback(): void {
    const state = this.read();
    if (!state.pending || state.pending.phase === 'staged' || state.pending.phase === 'recovery_required')
      throw new Error('No automatically recoverable activation');
    this.write({ ...state, lastFailure: 'startup', failedVersions: [...new Set([...state.failedVersions, state.pending.release.version])],
      pending: { ...state.pending, phase: 'rolling_back' } });
  }

  /** Call only after candidate death is confirmed, then start the previous version paused. */
  selectPrevious(): void {
    const state = this.read();
    if (state.pending?.phase !== 'rolling_back') throw new Error('Rollback has not begun');
    this.write({ ...state, current: state.pending.previous, pending: { ...state.pending, phase: 'recovering' } });
  }

  completeRollback(version: string): void {
    const state = this.read();
    if (state.pending?.phase !== 'recovering' || version !== state.current.version) throw new Error('Rollback readiness does not match this transaction');
    this.write({ ...state, pending: null });
  }

  recoveryFailed(): void {
    const state = this.read();
    if (!state.pending || !['rolling_back', 'recovering'].includes(state.pending.phase)) throw new Error('No rollback in progress');
    this.write({ ...state, lastFailure: 'recovery', pending: { ...state.pending, phase: 'recovery_required' } });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try { this.db.close(); } finally { this.lease.close(); }
  }
}
