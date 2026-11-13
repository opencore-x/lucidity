/** Doctor reconciles a lost archive acknowledgement using reads only. */
export class ArchiveDoctor {
  phase: 'checking' | 'waiting' = 'checking';
  private closed = false;
  private busy = false;
  private attempts = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly read: () => Promise<void>, private readonly available: () => boolean,
    private readonly changed: () => void, private readonly retryMs = 3000) {}

  async check(): Promise<void> {
    if (this.closed || this.busy) return;
    clearTimeout(this.timer);
    if (!this.available() || this.attempts >= 5) {
      this.phase = 'waiting'; this.changed(); return;
    }
    this.busy = true; this.phase = 'checking'; this.attempts++; this.changed();
    try { await this.read(); }
    catch { /* A failed read cannot establish whether the archive finished. */ }
    finally {
      this.busy = false;
      if (!this.closed) {
        if (this.attempts < 5 && this.available()) {
          this.timer = setTimeout(() => { void this.check(); }, this.retryMs * this.attempts);
          this.timer.unref?.();
        } else this.phase = 'waiting';
        this.changed();
      }
    }
  }
  resume(): void {
    if (this.closed) return;
    clearTimeout(this.timer); this.attempts = 0;
    void this.check();
  }
  close(): void { this.closed = true; clearTimeout(this.timer); }
}
