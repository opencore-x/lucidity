import { z } from 'zod';

export const VisibleMessagesSchema = z.object({
  messageIds: z.array(z.uuid()).min(1).max(50),
}).strict();

export const ChatReceiptSchema = z.object({
  messageId: z.uuid(),
  userId: z.uuid(),
  recipientName: z.string().optional(),
  deliveredAt: z.string().nullable(),
  readAt: z.string().nullable(),
});

export type ChatReceipt = z.infer<typeof ChatReceiptSchema>;

export function chatReceiptLabel(rows: readonly ChatReceipt[], group = false): string {
  const seen = rows.filter(row => row.readAt !== null);
  if (seen.length && !group) return 'Seen';
  if (seen.length) {
    const names = seen.map(row => row.recipientName || 'Former member').join(', ');
    return seen.length === rows.length
      ? `Seen by everyone · ${names}`
      : `Seen by ${names} · ${seen.length} of ${rows.length}`;
  }
  return rows.length > 0 && rows.every(row => row.deliveredAt !== null) ? 'Delivered' : 'Sent';
}

/** Send only the observed IDs. A failed acknowledgment is retried on the next observation. */
export class VisibleReceiptTracker {
  private readonly confirmed = new Set<string>();
  private sending = false;

  async report(visible: readonly string[], send: (ids: string[]) => Promise<void>) {
    if (this.sending) return;
    const ids = [...new Set(visible)].filter(id => !this.confirmed.has(id)).slice(0, 50);
    if (!ids.length) return;
    this.sending = true;
    try {
      await send(ids);
      for (const id of ids) this.confirmed.add(id);
    } catch {
      // The next observation can retry after reconnect, without acknowledging hidden IDs.
    } finally {
      this.sending = false;
    }
  }
}
