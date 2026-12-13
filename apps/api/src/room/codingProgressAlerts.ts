import { CodingProgressEventSchema } from '@lucidity/shared';
export type CodingAlert = { accountId: string; computerId: string; requestId: string; repoId: string; workerId?: string };

/** Only the authenticated daemon calls this. Replay and routine status changes stay quiet. */
export class CodingProgressAlerts {
  private sent = new Map<string, number>();
  constructor(private deliver: (alert: CodingAlert) => Promise<void>, private now: () => number = Date.now) {}
  async receive(accountId: string, computerId: string, frame: unknown): Promise<void> {
    const parsed = CodingProgressEventSchema.safeParse(frame);
    if (!parsed.success) return;
    const event = parsed.data;
    // Older daemons may still request uncertainty pushes. Silence alone needs no phone alert.
    if (!event.notify || event.progress.state !== 'needs_input') return;
    const age = this.now() - event.progress.checkedAt;
    if (age < -60_000 || age > 120_000) return;
    const key = `${accountId}:${computerId}:${event.requestId}:${event.progress.state}:${event.progress.lastActivityAt}`;
    if (this.sent.has(key)) return;
    this.sent.set(key, this.now());
    for (const [old, at] of this.sent) if (this.now() - at > 600_000) this.sent.delete(old);
    if (this.sent.size > 5000) this.sent.delete(this.sent.keys().next().value!);
    try { await this.deliver({ accountId, computerId, requestId: event.requestId, repoId: event.repoId, workerId: event.workerId }); }
    catch { /* The durable in-chat notice remains available if push delivery fails. */ }
  }
}
