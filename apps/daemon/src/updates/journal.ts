// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DaemonReleaseManifestSchema, DaemonReleaseSchema, DaemonUpdateChannelSchema, DaemonVersionSchema,
  daemonVersionSupported, decideDaemonUpdate, type DaemonInstallation, type DaemonRelease,
} from '@lucidity/shared';
import { DaemonLease } from '../daemonLease.js';
import { ManifestCheckpointSchema, verifyReleaseManifest } from './releases.js';

const InstalledSchema = z.object({ version: DaemonVersionSchema, stateEpoch: z.number().int().nonnegative() }).strict();
const JournalSchema = z.object({
  schema: z.literal(1),
  channel: DaemonUpdateChannelSchema,
  current: InstalledSchema,
  previous: InstalledSchema.nullable(),
  policy: DaemonReleaseManifestSchema.nullable(),
  checkpoint: ManifestCheckpointSchema.nullable(),
  failedVersions: z.array(DaemonVersionSchema),
  lastFailure: z.enum(['startup', 'recovery']).nullable(),
  pending: z.object({
    previous: InstalledSchema,
    release: DaemonReleaseSchema,
    phase: z.enum(['staged', 'activating', 'verifying', 'rolling_back', 'recovering', 'recovery_required']),
  }).strict().nullable(),
}).strict().refine((value) => (value.policy === null && value.checkpoint === null) ||
  (value.policy?.sequence === value.checkpoint?.sequence && value.policy?.channel === value.channel),
{ message: 'Release policy and checkpoint must agree' });
export type UpdateJournalState = z.infer<typeof JournalSchema>;
type InstallationEnvironment = Omit<DaemonInstallation, 'version' | 'stateEpoch' | 'channel' | 'failedVersions'>;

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
      if (!this.db.prepare('SELECT id FROM journal WHERE id=1').get()) {
        this.write({ schema: 1, channel: bootstrap.channel, current: { version: bootstrap.version, stateEpoch: bootstrap.stateEpoch },
          previous: null, policy: null, checkpoint: null, failedVersions: [], lastFailure: null, pending: null });
      }
      const state = this.read();
      if (state.channel !== bootstrap.channel) throw new Error('Changing the installed update channel requires explicit migration');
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

  private write(state: UpdateJournalState): void {
    const value = JSON.stringify(JournalSchema.parse(state));
    this.db.prepare('INSERT INTO journal(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(value);
  }

  acceptManifest(raw: string, keys: Readonly<Record<string, string>>, now = Date.now()): void {
    const state = this.read();
    const accepted = verifyReleaseManifest(raw, { keys, channel: state.channel, checkpoint: state.checkpoint ?? undefined, now });
    // One SQLite write commits both the replay protection and the enforced minimum.
    this.write({ ...state, policy: accepted.manifest, checkpoint: accepted.checkpoint });
  }

  decision(environment: InstallationEnvironment, now = Date.now()) {
    const state = this.read();
    if (!Number.isFinite(now) || !state.policy || Date.parse(state.policy.expiresAt) <= now) throw new Error('A fresh verified release policy is required');
    return decideDaemonUpdate(state.policy, { ...environment, ...state.current, channel: state.channel, failedVersions: state.failedVersions });
  }

  /** Expiry or network failure never lifts a previously known mandatory block. */
  allowNewWork(): boolean {
    const state = this.read();
    if (state.pending && state.pending.phase !== 'staged') return false;
    return !state.policy || daemonVersionSupported(state.current.version, state.policy);
  }

  /** Record only after an isolated installation has been prepared and verified. */
  recordStaged(prepared: DaemonRelease, environment: InstallationEnvironment, now = Date.now()): void {
    const state = this.read();
    if (state.pending) throw new Error('Another update transaction is pending');
    if (this.decision(environment, now).action !== 'stage' || !state.policy?.release) throw new Error('Release is not eligible for installation');
    if (JSON.stringify(DaemonReleaseSchema.parse(prepared)) !== JSON.stringify(state.policy.release))
      throw new Error('Prepared release differs from current policy');
    this.write({ ...state, pending: { previous: state.current, release: state.policy.release, phase: 'staged' } });
  }

  /** The caller has closed admission and drained active work; persist before stopping it. */
  beginActivation(environment: InstallationEnvironment, now = Date.now()): void {
    const state = this.read();
    if (state.pending?.phase !== 'staged') throw new Error('No staged update');
    if (this.decision(environment, now).action !== 'stage' ||
      JSON.stringify(state.policy?.release) !== JSON.stringify(state.pending.release))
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
