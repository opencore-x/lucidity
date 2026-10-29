import { RecallQuerySchema } from '@lucidity/shared';
import type { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';

export class RecallService {
  constructor(private conversations: ConversationRecall, private projects: ProjectRecall) {}
  search(input: unknown) { return this.conversations.search(input); }
  async project(input: unknown) {
    this.conversations.assertAccount();
    const result = await this.projects.search(RecallQuerySchema.parse(input));
    this.conversations.assertAccount();
    return result;
  }
  async read(id: string, revision: string) {
    this.conversations.assertAccount();
    const result = id.startsWith('live:') ? await this.projects.read(id, revision) : this.conversations.read(id, revision);
    this.conversations.assertAccount();
    return result;
  }
}
