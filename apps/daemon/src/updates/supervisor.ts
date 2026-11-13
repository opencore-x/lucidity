import { DAEMON_UPDATE_PROTOCOL, type DaemonUpdateStatus } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
import type { RuntimeHost } from './processHost.js';

type Environment = Parameters<UpdateJournal['decision']>[0];

/** Owns transitions, not release fetching or installation. One journal lease per supervisor. */
export class UpdateSupervisor {
  private busy = false;
  constructor(private readonly journal: UpdateJournal, private readonly host: RuntimeHost, private readonly options: {
    environment: Environment;
    now?: () => number;
    verifyCandidate?: () => void;
    onStatus?: (status: DaemonUpdateStatus) => void;
  }) {}

  private status(phase: DaemonUpdateStatus['phase'], problem?: DaemonUpdateStatus['problem']) {
    const state = this.journal.read();
    let required = !this.journal.allowNewWork();
    try { required = this.journal.decision(this.options.environment, this.options.now?.()).required; } catch {}
    // UI/reporting failures must never change the activation transaction.
    try { this.options.onStatus?.({ protocol: DAEMON_UPDATE_PROTOCOL, installedVersion: state.current.version,
      ...(state.pending ? { targetVersion: state.pending.release.version } : {}), phase, required, ...(problem ? { problem } : {}) }); } catch {}
  }

  private async exclusively<T>(run: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Another supervisor operation is in progress');
    this.busy = true;
    try { return await run(); } finally { this.busy = false; }
  }

  /** Called by a newly started supervisor before starting any daemon child. */
  boot(): Promise<'started' | 'rolled_back'> {
    return this.exclusively(async () => {
      const action = this.journal.recoveryAction();
      if (action === 'manual_recovery') {
        this.status('blocked', 'manual_recovery');
        throw new Error('Previous rollback failed; manual recovery is required');
      }
      if (action === 'rollback') { await this.rollback(); return 'rolled_back'; }
      await this.host.stop(); // Also proves that an orphan has released the daemon lock.
      if (action === 'discard_staged') this.journal.discardStaged();
      this.status('verifying');
      await this.host.start(this.journal.read().current.version);
      await this.openIfSupported();
      return 'started';
    });
  }

  /** The installer has already verified an isolated runtime and called recordStaged. */
  activateStaged(): Promise<'updated' | 'rolled_back'> {
    return this.exclusively(async () => {
      if (this.journal.read().pending?.phase !== 'staged') throw new Error('No prepared update to activate');
      this.status('waiting_for_work');
      try {
        await this.host.quiesce();
        // A phone or newer policy may have arrived while active work was finishing.
        this.journal.beginActivation(this.options.environment, this.options.now?.());
      } catch (error) {
        // No process was stopped. A timeout never authorizes killing active work.
        if (this.journal.allowNewWork()) {
          try { await this.host.resume(); }
          catch (resumeError) { throw new AggregateError([error, resumeError], 'Update postponed; could not resume the current daemon'); }
        }
        this.status('blocked');
        throw error;
      }
      try {
        this.status('restarting');
        await this.host.stop();
        this.journal.selectCandidate();
        this.status('verifying');
        const version = this.journal.read().current.version;
        await this.host.start(version);
        this.options.verifyCandidate?.();
        this.journal.commitHealthy(version);
      } catch (error) {
        try { await this.rollback(); }
        catch (recoveryError) { throw new AggregateError([error, recoveryError], 'Update failed and recovery could not finish'); }
        return 'rolled_back';
      }
      // The new process may accept work after this point. A lost resume receipt must
      // never cause a rollback that would stop potentially active new-version work.
      await this.openIfSupported();
      return 'updated';
    });
  }

  private async openIfSupported(): Promise<void> {
    if (this.journal.allowNewWork()) { await this.host.resume(); this.status('current'); }
    else this.status('blocked');
  }

  private async rollback(): Promise<void> {
    this.journal.beginRollback();
    this.status('restarting', 'startup');
    // If death cannot be proved, preserve rolling_back for a later recovery attempt.
    // Never switch versions, kill active work or misreport that the fallback started.
    await this.host.stop();
    this.journal.selectPrevious();
    try {
      this.status('verifying', 'startup');
      const version = this.journal.read().current.version;
      await this.host.start(version);
      this.journal.completeRollback(version);
    } catch (error) {
      this.journal.recoveryFailed();
      this.status('blocked', 'manual_recovery');
      throw error;
    }
    await this.openIfSupported();
    this.status('rolled_back', 'startup');
  }
}
