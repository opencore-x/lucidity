/** Reconcile an uncertain operation with reads only. A reconnect resumes the
 * same check; it never resubmits the original mutation. */
export class RecoveryRead {
  private closed = false;
  private busy = false;
  private attempts = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly read: () => Promise<boolean>, private readonly available: () => boolean,
    private readonly retryMs = 3000) {}

  async check(): Promise<void> {
    if (this.closed || this.busy) return;
    clearTimeout(this.timer);
    if (!this.available()) return;
    this.busy = true;
    try { if (await this.read()) this.close(); }
    catch { /* A failed read provides no evidence of the original outcome. */ }
    finally {
      this.busy = false;
      if (!this.closed && this.available()) {
        this.timer = setTimeout(() => { void this.check(); }, Math.min(30_000, this.retryMs * 2 ** Math.min(this.attempts++, 4)));
        this.timer.unref?.();
      }
    }
  }
  resume(): void { this.attempts = 0; void this.check(); }
  close(): void { this.closed = true; clearTimeout(this.timer); }
}
