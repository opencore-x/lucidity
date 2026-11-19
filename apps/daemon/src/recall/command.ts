import { RecallCommandSchema } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import type { RecallService } from './service.js';

export interface RecallBackend {
  search: ConversationRecall['search'];
  read: (id: string, revision: string) => ReturnType<ConversationRecall['read']> | ReturnType<RecallService['read']>;
  project?: RecallService['project'];
  personalSearch?: RecallService['personalSearch'];
  noteSource?: RecallService['noteSource'];
  binding?: () => string;
  memory?: RecallService['memory'];
}

export async function recallCommand(recall: RecallBackend, input: unknown, memoryRequestId?: string) {
  const request = RecallCommandSchema.parse(input);
  if (request.action === 'memory') {
    if (!recall.memory) throw new Error('Structured memory is unavailable on this computer.');
    return recall.memory(request.command, memoryRequestId);
  }
  if (request.action === 'note-source') {
    if (!recall.noteSource) throw new Error('Note citations are unavailable on this computer.');
    return recall.noteSource(request.path, request.revision, request.vaultPath);
  }
  if (request.action === 'search') return recall.search(request.query);
  if (request.action === 'project') {
    if (!recall.project) throw new Error('Project recall is unavailable on this computer.');
    return recall.project(request.query);
  }
  if (request.action === 'personal') {
    if (!recall.personalSearch) throw new Error('Personal recall is unavailable on this computer.');
    return recall.personalSearch(request.source, request.query);
  }
  if (request.owner && request.owner !== recall.binding?.())
    return { status: 'unavailable' as const, message: 'This source belongs to another account pairing. Reconnect the original account and computer.' };
  const result = await recall.read(request.id, request.revision);
  if (result.status !== 'available') return result;
  const { text, ...document } = result.document;
  const end = request.offset + 12_000;
  return { ...result, document: { ...document, text: text.slice(request.offset, end) },
    ...(text.length > end ? { nextOffset: end } : {}) };
}
