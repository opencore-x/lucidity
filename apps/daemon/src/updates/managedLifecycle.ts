import { lstatSync, readFileSync, unwatchFile, watchFile } from 'node:fs';
import { WorkAdmission } from './admission.js';
import { attachUpdateControl } from './processControl.js';

/** Managed workers bind account-scoped stores and sockets at boot. A successful
 * re-pair drains the worker before its supervisor boots it with the new key. */
export function watchManagedPairing(path: string, credentials: { apiKey: string; apiUrl: string },
  reconnect: () => void, interval = 1000): () => void {
  const dispose = () => unwatchFile(path, check);
  function check() {
    let next: { apiKey?: unknown; apiUrl?: unknown };
    try {
      if (!lstatSync(path).isFile()) return;
      next = JSON.parse(readFileSync(path, 'utf8'));
      if (!next || typeof next !== 'object') return;
    } catch { return; }
    if (typeof next.apiKey === 'string' && /^luc_pc_[a-f0-9]{64}$/.test(next.apiKey) &&
        next.apiKey !== credentials.apiKey && (next.apiUrl || 'http://localhost:3001') === credentials.apiUrl) {
      dispose();
      reconnect();
    }
  }
  watchFile(path, { interval, persistent: false }, check);
  check();
  return dispose;
}

/** Owns the interval between boot, relay authentication, draining and store closure. */
export class ManagedDaemonLifecycle {
  readonly admission = new WorkAdmission();
  private readonly closingController = new AbortController();
  get shutdownSignal(): AbortSignal { return this.closingController.signal; }
  private relayReady = false;
  private capabilities?: { computerId: string; features: string[] };
  private initialized = false;
  private announced = false;
  private closing = false;
  private cleanup?: () => Promise<void>;
  private resolveInitialization!: () => void;
  private initialization = new Promise<void>((resolve) => { this.resolveInitialization = resolve; });
  private shutdownPromise?: Promise<void>;
  private readonly control: ReturnType<typeof attachUpdateControl>;

  constructor(version: string, attach = attachUpdateControl) {
    this.control = attach({
      version, capabilities: () => this.capabilities,
      pause: () => this.admission.pause(),
      resume: () => {
        if (!this.initialized || !this.relayReady || this.closing)
          throw new Error('Daemon has not established current relay readiness');
        this.admission.resume();
      },
      shutdown: () => this.shutdown(),
    });
  }

  relayChanged(ready: boolean, capabilities?: { computerId: string; features: string[] }): void {
    this.capabilities = ready ? capabilities : undefined;
    this.relayReady = ready;
    this.announce();
  }

  /** Register cleanup only when startup recovery and local server startup finished. */
  initialize(cleanup: () => Promise<void>): void {
    if (this.initialized) throw new Error('Daemon initialization already completed');
    this.cleanup = cleanup;
    this.initialized = true;
    this.resolveInitialization();
    this.announce();
  }

  private announce(): void {
    if (this.initialized && this.relayReady && !this.closing && !this.announced) {
      this.control.announceReady();
      this.announced = true;
    }
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closing = true;
    this.closingController.abort();
    const drained = this.admission.pause();
    return this.shutdownPromise = (async () => {
      await drained;
      await this.initialization;
      await this.cleanup!();
      this.control.dispose();
    })();
  }
}
