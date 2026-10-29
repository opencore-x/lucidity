import { createHash } from 'node:crypto';
import { RecallQuerySchema, type RecallResult } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';

/** One computer owner's saved conversations. Neither provider session state nor an external vector service. */
export class ConversationRecall {
  private owner: string;
  constructor(private store: RuntimeStore, private workspaces: Pick<WorkspaceRegistry, 'recallDocuments' | 'recallScope'>,
    private account: () => { apiUrl: string; apiKey: string }) {
    this.owner = this.accountKey();
    // Existing local history belongs to the owner who first enables recall. Never silently transfer on re-pairing.
    if (!store.get('recall-owner', 'account')) store.set('recall-owner', 'account', this.owner);
  }
  private accountKey() { return createHash('sha256').update(JSON.stringify(this.account())).digest('hex'); }
  assertAccount() {
    if (this.accountKey() !== this.owner || this.store.get('recall-owner', 'account') !== this.owner)
      throw new Error('Saved conversation recall is unavailable for this account. The local history belongs to another pairing.');
  }
  binding() { this.assertAccount(); return this.owner; }
  private refresh() {
    this.assertAccount();
    const scope = this.owner + this.workspaces.recallScope();
    if (!this.store.recall.current(scope)) this.store.transaction(() => this.store.recall.sync(scope, this.workspaces.recallDocuments()));
  }
  search(input: unknown): RecallResult {
    const query = RecallQuerySchema.parse(input);
    this.refresh();
    return { ...this.store.recall.search(query), coverage: [{ source: 'conversations', status: 'partial',
      detail: 'Saved completed Code turns and source-linked timelines on this paired computer, including archived worktrees. Cleared/deleted worktrees and unimported provider history are excluded. Project IDs are not inferred from repository names; use repoId for Code history. Ask history is not yet indexed.' }] };
  }
  read(id: string, revision: string) {
    this.refresh();
    const document = this.store.recall.read(id);
    if (!document) return { status: 'unavailable' as const, message: 'This source is no longer available in the current scope.' };
    if (document.revision !== revision) return { status: 'changed' as const, message: 'This source changed. Search again for its current revision.' };
    return { status: 'available' as const, document, related: this.store.recall.context(document),
      notice: 'Related excerpts include nearby and latest saved entries in this conversation. They are bounded, not a complete history. Check later corrections before treating an old choice as current.' };
  }
}
