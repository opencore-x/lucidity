import { z } from 'zod';
import { RecallQuerySchema } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import type { RecallService } from './service.js';

export interface RecallBackend {
  search: ConversationRecall['search'];
  read: (id: string, revision: string) => ReturnType<ConversationRecall['read']> | ReturnType<RecallService['read']>;
  project?: RecallService['project'];
  personalSearch?: RecallService['personalSearch'];
}

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), query: RecallQuerySchema }),
  z.object({ action: z.literal('project'), query: RecallQuerySchema }),
  z.object({ action: z.literal('personal'), source: z.enum(['notes', 'journal']), query: RecallQuerySchema }),
  z.object({ action: z.literal('read'), id: z.string().min(1).max(2000), revision: z.string().min(1).max(100),
    offset: z.number().int().min(0).max(10_000_000).default(0) }),
]);
export async function recallCommand(recall: RecallBackend, input: unknown) {
  const request = command.parse(input);
  if (request.action === 'search') return recall.search(request.query);
  if (request.action === 'project') {
    if (!recall.project) throw new Error('Project recall is unavailable on this computer.');
    return recall.project(request.query);
  }
  if (request.action === 'personal') {
    if (!recall.personalSearch) throw new Error('Personal recall is unavailable on this computer.');
    return recall.personalSearch(request.source, request.query);
  }
  const result = await recall.read(request.id, request.revision);
  if (result.status !== 'available') return result;
  const { text, ...document } = result.document;
  const end = request.offset + 12_000;
  return { ...result, document: { ...document, text: text.slice(request.offset, end) },
    ...(text.length > end ? { nextOffset: end } : {}) };
}
