import { WorkAdmission } from './admission.js';
import { attachUpdateControl } from './processControl.js';

/** Owns the interval between boot, relay authentication, draining and store closure. */
export class ManagedDaemonLifecycle {
  readonly admission = new WorkAdmission();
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
    const drained = this.admission.pause();
    return this.shutdownPromise = (async () => {
      await drained;
      await this.initialization;
      await this.cleanup!();
      this.control.dispose();
    })();
  }
}
