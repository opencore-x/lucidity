import { join } from 'node:path';
import { z } from 'zod';
import { WorkAdmission } from './admission.js';
import { readMetadata } from './installationStore.js';
const Request = z.object({ action: z.enum(['acquire', 'status', 'release']), nonce: z.string().uuid() }).strict();

/** A committed activation must also boot normally after a later login/restart. */
export async function developmentStartupNonce(directory: string, env = process.env): Promise<string | undefined> {
  if (!env.LUCIDITY_DEVELOPMENT_NONCE) return undefined;
  const nonce = z.string().uuid().parse(env.LUCIDITY_DEVELOPMENT_NONCE);
  const slot = z.string().regex(/^\d+\.\d+\.\d+-dev-[a-f0-9]{16}$/).parse(env.LUCIDITY_DEVELOPMENT_SLOT);
  const state = await readMetadata<{ schema: number; active?: string; pending?: { phase?: unknown } }>(join(directory, 'installations/.maintenance/development.json'));
  if (state.schema !== 1) throw new Error('Invalid development activation state');
  // Preparation has not closed admission on the already committed runtime.
  return state.active === slot && (!state.pending || state.pending.phase === 'prepared') ? undefined : nonce;
}

/** Standalone development only. The local authenticated gateway owns this lease;
 * managed releases continue to use their inherited supervisor IPC exclusively. */
export class DevelopmentAdmission {
  private owner?: string;
  private timer?: NodeJS.Timeout;
  private initialized = false;
  private relay = false;
  private closing = false;
  private startup: boolean;
  constructor(private admission: WorkAdmission, nonce?: string, private timeout = 30_000) {
    this.owner = nonce; this.startup = !!nonce;
  }
  get startupPaused() { return this.startup; }
  initialize() { this.initialized = true; }
  relayChanged(ready: boolean) { this.relay = ready; }
  command(raw: unknown) {
    const { action, nonce } = Request.parse(raw);
    if (this.closing) throw new Error('Daemon is shutting down');
    if (action === 'acquire') {
      if (this.owner && this.owner !== nonce) throw new Error('Another refresh owns admission');
      if (!this.owner) {
        if (!this.admission.accepting) throw new Error('Admission is already closed');
        this.owner = nonce; void this.admission.pause();
      }
      clearTimeout(this.timer);
      // An unverified candidate never resumes itself when its activator disappears.
      if (!this.startup) this.timer = setTimeout(() => {
        this.owner = undefined; if (!this.closing) this.admission.resume();
      }, this.timeout).unref();
    } else if (action === 'release') {
      if (this.owner !== nonce) throw new Error('Refresh does not own admission');
      if (!this.initialized || !this.relay) throw new Error('Daemon has not established readiness');
      clearTimeout(this.timer); this.owner = undefined; this.startup = false; this.admission.resume();
    }
    return { protocol: 1, pid: process.pid, ready: this.initialized && this.relay,
      owned: this.owner === nonce, accepting: this.admission.accepting, active: this.admission.activeCount };
  }
  dispose() { this.closing = true; clearTimeout(this.timer); }
}
