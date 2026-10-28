/** One gate per managed daemon. Register work before its first asynchronous step. */
export class WorkAdmission {
  private open = false;
  private active = 0;
  private drained = new Set<() => void>();

  get accepting(): boolean { return this.open; }
  get activeCount(): number { return this.active; }

  resume(): void { this.open = true; }

  /** Closing admission is synchronous; already admitted work is never cancelled. */
  pause(): Promise<void> {
    this.open = false;
    if (!this.active) return Promise.resolve();
    return new Promise((resolve) => this.drained.add(resolve));
  }

  enter(): () => void {
    if (!this.open) throw new Error('Computer update in progress; new work is paused');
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
    try { return await work(); } finally { leave(); }
  }
}
