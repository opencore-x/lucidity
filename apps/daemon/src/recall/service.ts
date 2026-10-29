import { RecallQuerySchema, type RecallResult, type RecallDocument, type RecallHit, type RecallReadResult } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { PersonalRecall } from './personal.js';
import { sourceLocator, checked } from './documents.js';

export class RecallService {
  constructor(private conversations: ConversationRecall, private projects: ProjectRecall, private personal?: PersonalRecall, private computerId?: string) {}
  binding() { return this.conversations.binding(); }
  private link<T extends RecallDocument | RecallHit>(doc: T): T {
    if (!this.computerId) return doc;
    const params = new URLSearchParams({ id: doc.id, revision: doc.revision, computer: this.computerId, owner: this.binding() });
    return { ...doc, href: `lucidity://recall/source?${params}` };
  }
  private linked(result: RecallResult): RecallResult { return { ...result, hits: result.hits.map(h => this.link(h)) }; }
  search(input: unknown) { return this.linked(this.conversations.search(input)); }
  async project(input: unknown) {
    this.conversations.assertAccount();
    const result = await this.projects.search(RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return this.linked(result);
  }
  async read(id: string, revision: string): Promise<RecallReadResult> {
    this.conversations.assertAccount();
    const personal = id.startsWith('live:') && ['note', 'journal'].includes(sourceLocator(id).kind);
    const result = personal ? await this.personal?.read(id, revision) ?? checked(undefined, revision)
      : id.startsWith('live:') ? await this.projects.read(id, revision) : this.conversations.read(id, revision);
    this.conversations.assertAccount();
    return result.status === 'available' ? { ...result, document: this.link(result.document),
      ...('related' in result && Array.isArray(result.related) ? { related: result.related.map(h => this.link(h)) } : {}) } : result;
  }
  async personalSearch(source: 'notes' | 'journal', input: unknown) {
    this.conversations.assertAccount();
    if (!this.personal) throw new Error('Personal recall is unavailable.');
    const result = await this.personal.search(source, RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return this.linked(result);
  }
}
