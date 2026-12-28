import { z } from 'zod';
import { HostWriteReplySchema, HostWriteSendSchema } from './hostWriteControl.js';
import { PairedLanBindingSchema } from './pairedLanReads.js';
import type { CodeSendReply, FrozenCodeSend } from './verifiedCodeDelivery.js';

/** A sibling of the read path, so an agent that predates writes answers 404 rather than refusing. */
export const PAIRED_LAN_WRITE_PATH = '/v1/paired-writes';
export const PAIRED_LAN_WRITE_BYTES = 256 * 1024;

/** The binding only narrows the verified TLS session. It carries no authority. */
export const PairedLanWriteSchema = z.strictObject({
  kind: z.enum(['paired-lan-send', 'paired-lan-receipt']),
  binding: PairedLanBindingSchema,
  message: HostWriteSendSchema.extend({ workerId: z.uuidv7() }),
});

export function pairedLanWriteBody(kind: 'send' | 'receipt', binding: z.input<typeof PairedLanBindingSchema>,
  { scope: _scope, ...message }: FrozenCodeSend) {
  return JSON.stringify(PairedLanWriteSchema.parse({ kind: `paired-lan-${kind}`, binding, message }));
}

export const pairedLanWriteDenied = {
  state: 'denied', reason: 'Your computer refused this Wi-Fi send. Your message is saved.',
} as const;

export function pairedLanWriteReply(status: number, body: string): CodeSendReply {
  if (status === 401 || status === 403) return pairedLanWriteDenied;
  if (status === 404) return { state: 'unavailable', unsent: true };
  if (status !== 200) return { state: 'unavailable' };
  try {
    const parsed = HostWriteReplySchema.safeParse(JSON.parse(body));
    if (parsed.success) return parsed.data;
  } catch { /* A lost response must be checked by receipt. */ }
  return { state: 'unavailable' };
}
