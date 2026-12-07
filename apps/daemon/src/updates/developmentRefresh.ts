import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { InstallationStore, readMetadata, writeMetadata } from './installationStore.js';
import { prepareDevelopmentRuntime } from './installer.js';
import { retainInstallations, type RetentionReport } from './retention.js';
import type { Reference } from './installationReferences.js';
const Slot = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/);
const State = z.object({ schema: z.literal(1), active: Slot.optional(), rollback: Slot.optional(),
  resume: z.object({ slot: Slot, nonce: z.string().uuid() }).optional(),
  pending: z.object({ candidate: Slot, previous: Slot.optional(), nonce: z.string().uuid(),
    phase: z.enum(['prepared', 'activating', 'verifying', 'recovery_required']) }).optional(),
  verified: z.array(z.object({ slot: Slot, at: z.string().datetime(), source: z.string().max(4096) })).max(100),
}).strict();
export type DevelopmentState = z.infer<typeof State>;
export type DevelopmentService = {
  /** Returns the selected slot, loaded service PID and exact process/readiness evidence. */
  inspect(): Promise<{ slot: string; loaded: boolean; healthy: boolean; pid?: number }>;
  /** Closes admission atomically. Unsupported legacy services must refuse, not guess idle. */
  quiesce(nonce: string): Promise<void>;
  activate(slot: string, nonce: string): Promise<void>;
  verify(slot: string, nonce: string, legacyRollback?: boolean): Promise<void>;
  resume(nonce: string): Promise<void>;
  references(): Promise<Reference[]>;
};

/** The maintained development workflow uses the package installer and retention core.
 * It holds the same store lease from preparation through activation and cleanup. */
export class DevelopmentRefresh {
  readonly statePath: string;
  constructor(readonly store: InstallationStore, private service: DevelopmentService, private retryMs = 1000) {
    this.statePath = join(store.metadata, 'development.json');
  }
  async state(): Promise<DevelopmentState> {
    await this.store.assertLocked();
    try { return State.parse(await readMetadata(this.statePath)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schema: 1, verified: [] }; throw error; }
  }
  private save(state: DevelopmentState) { return writeMetadata(this.statePath, State.parse(state)); }
  private verified(state: DevelopmentState, slot: string, source: string) {
    state.verified = [{ slot, at: new Date().toISOString(), source }, ...state.verified.filter(v => v.slot !== slot)].slice(0, 100);
  }
  async adoptRollback(receiptPath: string) {
    const receipt = await readMetadata<{ phase: string; candidate: string; at: string }>(receiptPath);
    if (receipt.phase !== 'complete' || !Number.isFinite(Date.parse(receipt.at))) throw new Error('Expected a completed legacy readiness receipt');
    const name = receipt.candidate.slice(this.store.root.length + 1).split('/')[0]!;
    const installation = await this.store.inspect(name);
    if (receipt.candidate !== join(installation.packagePath, 'dist/index.js')) throw new Error('Receipt belongs to another installation');
    const state = await this.state(); state.rollback = name;
    state.verified = [{ slot: name, at: new Date(receipt.at).toISOString(), source: receiptPath },
      ...state.verified.filter(v => v.slot !== name)].slice(0, 100);
    await this.save(state);
  }
  /** One slow health answer must not decide that a running daemon is unverified. */
  private async inspectSettled() {
    let live = await this.service.inspect();
    for (let attempt = 1; !live.healthy && live.loaded && attempt < 3; attempt++) {
      await delay(this.retryMs);
      live = await this.service.inspect();
    }
    return live;
  }
  async cleanup(dryRun = false, extra: Reference[] = []): Promise<RetentionReport> {
    return retainInstallations(this.store, async () => {
      const state = await this.state(), live = await this.inspectSettled();
      const pending = state.pending;
      return { healthy: live.healthy, active: this.store.slot(live.slot),
        rollback: state.rollback && state.verified.some(v => v.slot === state.rollback) ? this.store.slot(state.rollback) : undefined,
        references: [
          ...(state.resume ? [{ path: this.store.slot(state.resume.slot), reason: 'development resume in progress' }] : []),
          ...(pending ? [pending.candidate, pending.previous].filter((n): n is string => !!n).map(n =>
            ({ path: this.store.slot(n), reason: 'development refresh in progress' })) : []),
          ...extra, ...await this.service.references(),
        ] };
    }, { dryRun });
  }
  async prepare(archive: string, version: string, npmCli: string) {
    const state = await this.state(), live = await this.inspectSettled();
    if (state.resume || state.pending && state.pending.phase !== 'prepared') throw new Error('Recover the interrupted activation before preparing another candidate');
    if (live.healthy) { state.active = live.slot; this.verified(state, live.slot, 'live service readiness'); }
    // Existing accumulation and a superseded prepared candidate can be reclaimed before a large install.
    const before = await this.cleanup(false);
    const runtime = await prepareDevelopmentRuntime(archive, version, this.store.root, { npmCli, lease: this.store });
    state.pending = { candidate: runtime.name, previous: live.slot, nonce: randomUUID(), phase: 'prepared' };
    await this.save(state);
    return { runtime, cleanup: before };
  }
  async activate(): Promise<{ state: DevelopmentState; cleanup?: RetentionReport }> {
    const state = await this.state(), pending = state.pending;
    if (!pending) {
      if (!state.resume) throw new Error('No prepared development refresh');
      await this.service.verify(state.resume.slot, state.resume.nonce);
      await this.service.resume(state.resume.nonce);
      delete state.resume; await this.save(state);
      return { state, cleanup: await this.cleanup() };
    }
    await this.store.inspect(pending.candidate);
    const live = await this.service.inspect();
    if (live.slot !== pending.previous && live.slot !== pending.candidate) throw new Error('Service changed since preparation; candidate retained');
    if (live.slot !== pending.candidate) {
      if (live.loaded) await this.service.quiesce(pending.nonce);
      // Recheck the selected installation after draining, before persisting intent.
      if ((await this.service.inspect()).slot !== live.slot) throw new Error('Service changed during drain');
      pending.phase = 'activating'; await this.save(state);
      try { await this.service.activate(pending.candidate, pending.nonce); }
      catch (error) { return this.rollback(state, error); }
    }
    try {
      pending.phase = 'verifying'; await this.save(state);
      await this.service.verify(pending.candidate, pending.nonce);
    } catch (error) { return this.rollback(state, error); }
    // Commit before resume; loss of a resume reply must never roll back admitted work.
    state.active = pending.candidate;
    if (pending.previous && pending.previous !== pending.candidate && state.verified.some(v => v.slot === pending.previous)) state.rollback = pending.previous;
    this.verified(state, pending.candidate, 'activation readiness'); delete state.pending;
    state.resume = { slot: pending.candidate, nonce: pending.nonce };
    await this.save(state);
    await this.service.resume(pending.nonce);
    delete state.resume; await this.save(state);
    return { state, cleanup: await this.cleanup() };
  }
  private async rollback(state: DevelopmentState, original: unknown): Promise<never> {
    const pending = state.pending!;
    if (!pending.previous || !state.verified.some(v => v.slot === pending.previous)) throw original;
    pending.phase = 'recovery_required'; await this.save(state);
    const live = await this.service.inspect();
    if (live.slot !== pending.previous && live.slot !== pending.candidate) throw new Error('Service changed during failed activation; no rollback attempted');
    // The failed candidate was started paused. Prove the drain boundary if it is alive.
    if (live.loaded) await this.service.quiesce(pending.nonce);
    await this.service.activate(pending.previous, pending.nonce);
    await this.service.verify(pending.previous, pending.nonce, true);
    state.active = pending.previous; delete state.pending;
    state.resume = { slot: pending.previous, nonce: pending.nonce }; await this.save(state);
    await this.service.resume(pending.nonce);
    delete state.resume; await this.save(state);
    await this.cleanup();
    throw new Error(`Development activation failed and the previous installation was restored: ${(original as Error).message}`);
  }
}
