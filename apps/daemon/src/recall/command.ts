import { z } from 'zod';
import { RecallQuerySchema } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), query: RecallQuerySchema }),
  z.object({ action: z.literal('read'), id: z.string().min(1).max(2000), revision: z.string().min(1).max(100),
    offset: z.number().int().min(0).max(10_000_000).default(0) }),
]);
export function recallCommand(recall: Pick<ConversationRecall, 'search' | 'read'>, input: unknown) {
  const request = command.parse(input);
  if (request.action === 'search') return recall.search(request.query);
  const result = recall.read(request.id, request.revision);
  if (result.status !== 'available') return result;
  const { text, ...document } = result.document;
  const end = request.offset + 12_000;
  return { ...result, document: { ...document, text: text.slice(request.offset, end) },
    ...(text.length > end ? { nextOffset: end } : {}) };
}
