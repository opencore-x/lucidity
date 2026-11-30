import { RecallQuerySchema, type RecallResult, type RecallDocument, type RecallHit, type RecallReadResult } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { PersonalRecall } from './personal.js';
import { sourceLocator, checked } from './documents.js';
import { MemoryStore } from './memories.js';
import { MemoryService } from './memoryService.js';
import type { RuntimeStore } from '../runtimeStore.js';

export class RecallService {
  private memories?: MemoryService;
  constructor(private conversations: ConversationRecall, private projects: ProjectRecall, private personal?: PersonalRecall, private computerId?: string) {}
  binding() { return this.conversations.binding(); }
  subscribeMemoryActivity(listener: (checking: boolean) => void) {
    return this.memories?.subscribeActivity(listener);
  }
  enableMemory(store: RuntimeStore, root: string) {
    const memories = new MemoryStore(store, () => this.conversations.assertAccount());
    this.memories = new MemoryService(memories, { authorize: () => this.conversations.assertAccount(),
      project: id => this.projects.authorize(id), read: (id, revision) => this.original(id, revision),
      current: requestId => this.conversations.current(requestId) }, root);
    this.conversations.setFilter(doc => memories.allows(doc));
  }
  async memory(input: unknown, requestId?: string) {
    if (!this.memories) throw new Error('Structured memory is unavailable.');
    const result = await this.memories.command(input, requestId);
    return { ...result, memories: result.memories.map(memory => ({ ...memory,
      sources: memory.sources.map(source => ({ ...source, href: this.sourceHref(source.id, source.revision) })) })) };
  }
  async memoryContext(query?: string, projectId?: string) {
    const text = await this.memories?.context(query, projectId);
    if (!text) return undefined;
    const packet = JSON.parse(text);
    packet.memories = packet.memories.map((memory: { sources: Array<{ id: string; revision: string }> }) => ({ ...memory,
      sources: memory.sources.map(source => ({ ...source, href: this.sourceHref(source.id, source.revision) })) }));
    return JSON.stringify(packet);
  }
  private link<T extends RecallDocument | RecallHit>(doc: T): T {
    if (!this.computerId) return doc;
    return { ...doc, href: this.sourceHref(doc.id, doc.revision) };
  }
  private sourceHref(id: string, revision: string) {
    if (!this.computerId) return undefined;
    return `lucidity://recall/source?${new URLSearchParams({ id, revision, computer: this.computerId, owner: this.binding() })}`;
  }
  private linked(result: RecallResult): RecallResult { return { ...result, hits: result.hits.map(h => this.link(h)) }; }
  private visible(result: RecallResult): RecallResult {
    return { ...result, hits: result.hits.filter(h => !this.memories || this.memories.store.allows({ ...h, text: h.excerpt })) };
  }
  search(input: unknown) { return this.linked(this.conversations.search(input)); }
  async project(input: unknown) {
    this.conversations.assertAccount();
    const result = await this.projects.search(RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return this.linked(this.visible(result));
  }
  private async original(id: string, revision: string): Promise<RecallReadResult> {
    this.conversations.assertAccount();
    const personal = id.startsWith('live:') && ['note', 'journal'].includes(sourceLocator(id).kind);
    const result = personal ? await this.personal?.read(id, revision) ?? checked(undefined, revision)
      : id.startsWith('live:') ? await this.projects.read(id, revision) : this.conversations.original(id, revision);
    this.conversations.assertAccount();
    return result;
  }
  noteSource(path: string, revision: string, vaultPath: string): RecallReadResult {
    this.conversations.assertAccount();
    const result = this.personal?.noteSource(path, revision, vaultPath) ?? checked(undefined, revision);
    this.conversations.assertAccount();
    return this.visibleRead(result);
  }
  async read(id: string, revision: string): Promise<RecallReadResult> {
    const result = id.startsWith('live:') ? await this.original(id, revision) : this.conversations.read(id, revision);
    return this.visibleRead(result);
  }
  private visibleRead(result: RecallReadResult): RecallReadResult {
    if (result.status === 'available' && this.memories && !this.memories.store.allows(result.document))
      return { status: 'unavailable', message: 'This source was suppressed by a memory you asked Lucid to forget. The original remains in its conversation or document.' };
    return result.status === 'available' ? { ...result, document: this.link(result.document),
      ...('related' in result && Array.isArray(result.related) ? { related: result.related.map(h => this.link(h)) } : {}) } : result;
  }
  async personalSearch(source: 'notes' | 'journal', input: unknown) {
    this.conversations.assertAccount();
    if (!this.personal) throw new Error('Personal recall is unavailable.');
    const result = await this.personal.search(source, RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return this.linked(this.visible(result));
  }
}
