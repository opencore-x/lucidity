import { AsyncLocalStorage } from 'node:async_hooks';

export class WorkPausedError extends Error {
  constructor() { super('Computer update in progress; new work is paused'); }
}

/** One gate per managed daemon. Register work before its first asynchronous step. */
export class WorkAdmission {
  private open = false;
  private active = 0;
  private drained = new Set<() => void>();
  private resumed = new Set<() => void>();
  private scope = new AsyncLocalStorage<{ active: boolean }>();

  get accepting(): boolean { return this.open; }
  get activeCount(): number { return this.active; }

  resume(): void {
    if (this.open) return;
    this.open = true;
    for (const listener of this.resumed) listener();
  }

  onResume(listener: () => void): () => void {
    this.resumed.add(listener);
    return () => { this.resumed.delete(listener); };
  }

  /** Closing admission is synchronous; already admitted work is never cancelled. */
  pause(): Promise<void> {
    this.open = false;
    if (!this.active) return Promise.resolve();
    return new Promise((resolve) => this.drained.add(resolve));
  }

  enter(): () => void {
    if (!this.open && !this.scope.getStore()?.active)
      throw new WorkPausedError();
    return this.track();
  }

  private track(): () => void {
    this.active++;
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      if (--this.active === 0) {
        for (const resolve of this.drained) resolve();
        this.drained.clear();
      }
    };
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    const leave = this.enter();
    const scope = { active: true };
    return this.scope.run(scope, async () => {
      try { return await work(); } finally { scope.active = false; leave(); }
    });
  }

  /** Cancellation and approval may finish active work, but cannot admit new work. */
  async control<T>(work: () => Promise<T>): Promise<T> {
    if (!this.open && !this.active)
      throw new WorkPausedError();
    const leave = this.track();
    try { return await work(); } finally { leave(); }
  }
}
