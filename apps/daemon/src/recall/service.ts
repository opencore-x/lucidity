import { RecallQuerySchema } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { PersonalRecall } from './personal.js';
import { sourceLocator, checked } from './documents.js';

export class RecallService {
  constructor(private conversations: ConversationRecall, private projects: ProjectRecall, private personal?: PersonalRecall) {}
  search(input: unknown) { return this.conversations.search(input); }
  async project(input: unknown) {
    this.conversations.assertAccount();
    const result = await this.projects.search(RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return result;
  }
  async read(id: string, revision: string) {
    this.conversations.assertAccount();
    const personal = id.startsWith('live:') && ['note', 'journal'].includes(sourceLocator(id).kind);
    const result = personal ? await this.personal?.read(id, revision) ?? checked(undefined, revision)
      : id.startsWith('live:') ? await this.projects.read(id, revision) : this.conversations.read(id, revision);
    this.conversations.assertAccount();
    return result;
  }
  async personalSearch(source: 'notes' | 'journal', input: unknown) {
    this.conversations.assertAccount();
    if (!this.personal) throw new Error('Personal recall is unavailable.');
    const result = await this.personal.search(source, RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return result;
  }
}
