import { ComputerAlertSchema } from '@lucidity/shared';

export type ComputerWarning = { accountId: string; computerId: string; computerName: string; freeBytes: number };
const QUIET_MS = 12 * 60 * 60_000;

/** Only the authenticated daemon calls this. One warning per computer, however often it reports. */
export class ComputerAlerts {
  private sent = new Map<string, number>();
  constructor(private deliver: (warning: ComputerWarning) => Promise<void>, private now: () => number = Date.now) {}

  async receive(accountId: string, computer: { id: string; name: string }, frame: unknown): Promise<void> {
    const parsed = ComputerAlertSchema.safeParse(frame);
    if (!parsed.success || parsed.data.computerId !== computer.id) return;
    const age = this.now() - parsed.data.checkedAt;
    if (age < -60_000 || age > 120_000) return;
    const key = `${accountId}:${computer.id}:${parsed.data.alert}`;
    const last = this.sent.get(key);
    if (last !== undefined && this.now() - last < QUIET_MS) return;
    this.sent.set(key, this.now());
    if (this.sent.size > 5000) this.sent.delete(this.sent.keys().next().value!);
    try {
      await this.deliver({ accountId, computerId: computer.id, computerName: computer.name, freeBytes: parsed.data.freeBytes });
    } catch {
      /* The computer shows its own notification and reports again tomorrow. */
    }
  }
}
