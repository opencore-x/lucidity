import { ComputerAlertSchema, type ComputerAlert } from '@lucidity/shared';

export type ComputerWarning = {
  accountId: string; computerId: string; computerName: string; freeBytes: number; alert: ComputerAlert['alert'];
};
/** The computer paces its own warnings. This only stops a faulty one flooding the phone. */
const QUIET_MS = 30 * 60_000;

/** Only the authenticated daemon calls this. */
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
      await this.deliver({ accountId, computerId: computer.id, computerName: computer.name,
        freeBytes: parsed.data.freeBytes, alert: parsed.data.alert });
    } catch {
      /* The computer has shown its own notification. */
    }
  }
}
