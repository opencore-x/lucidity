import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryCommandSchema, type MemoryRecord, type RecallDocument } from '@lucidity/shared';
import { parseFacts } from '@lucidity/runtime';
import type { RuntimeStore } from '../runtimeStore.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const normal = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
type Tombstone = { id: string; projectId?: string; facts: string[]; sources: string[]; conversations?: string[] };

/** SQLite is the sole memory authority. Receipts and tombstones commit with each mutation. */
export class MemoryStore {
  constructor(private store: RuntimeStore, private authorize: () => void) {}
  importLegacy(root: string) {
    this.authorize();
    this.store.transaction(() => {
      if (this.store.get('memory-migrations', 'legacy-v1')) return;
      const path = join(root, 'MEMORY.md');
      const body = existsSync(path) ? readFileSync(path, 'utf8') : '';
      const at = new Date().toISOString();
      // Preserve every bullet, including duplicates and facts beyond the old cap. The original file is untouched.
      parseFacts(body).forEach((text, index) => {
        const id = `legacy:${index}:${hash(text)}`;
        this.store.set('memories', id, { id, key: `Imported fact ${index + 1}`, text, certainty: 'unknown',
          sources: [], version: 1, state: 'active', provenance: 'legacy', createdAt: at, updatedAt: at, history: [] } satisfies MemoryRecord);
      });
      this.store.set('memory-migrations', 'legacy-v1', { at, path, revision: hash(body) });
    });
  }
  list(projectId?: string, includeForgotten = false): MemoryRecord[] {
    this.authorize();
    return this.store.list<MemoryRecord>('memories').filter(m => m.projectId === projectId && (includeForgotten || m.state === 'active'));
  }
  revision() {
    this.authorize();
    return hash(JSON.stringify([this.store.list('memories'), this.store.list('memory-tombstones')]));
  }
  supportingConversations(id: string): string[] {
    this.authorize();
    return this.store.get<string[]>('memory-source-conversations', id) ?? [];
  }
  /** Source IDs, not revisions, prevent automatic re-extraction after an original is edited. */
  allows(doc: Pick<RecallDocument, 'id' | 'text' | 'sourceIds' | 'projectId' | 'conversationId'>): boolean {
    this.authorize();
    return !this.store.list<Tombstone>('memory-tombstones').some(t =>
      (t.sources.includes(doc.id) || doc.sourceIds?.some(s => t.sources.includes(s.id)) || (doc.conversationId && t.conversations?.includes(doc.conversationId))) ||
      (t.projectId === doc.projectId && t.facts.includes(hash(normal(doc.text)))));
  }
  mutate(input: unknown, suppressConversations: string[] = []): MemoryRecord {
    this.authorize();
    const command = MemoryCommandSchema.parse(input);
    if (command.action === 'list') throw new Error('Use list for reading memories.');
    if (command.action !== 'forget' && command.certainty === 'inferred' && !command.sources.length)
      throw new Error('Inferred memories require original supporting sources.');
    return this.store.transaction(() => {
      const fingerprint = hash(JSON.stringify(command));
      const receipt = this.store.get<{ fingerprint: string; id: string }>('memory-receipts', command.operationId);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) throw new Error('This operation ID belongs to a different memory change.');
        return this.store.get<MemoryRecord>('memories', receipt.id)!; // Never replay forgotten text from a receipt.
      }
      const at = new Date().toISOString();
      let memory: MemoryRecord;
      if (command.action === 'remember') {
        const tombstones = this.store.list<Tombstone>('memory-tombstones').filter(t => t.projectId === command.projectId &&
          (t.facts.includes(hash(normal(command.text))) || command.sources.some(s => t.sources.includes(s.id))));
        if (tombstones.length && !command.reRemember) throw new Error('This was forgotten. Explicit re-remember is required; retained evidence cannot relearn it automatically.');
        const existing = this.list(command.projectId).find(m => normal(m.key) === normal(command.key));
        if (existing && (normal(existing.text) !== normal(command.text) || existing.certainty !== command.certainty ||
          (command.pinned !== undefined && !!existing.pinned !== command.pinned)))
          throw new Error('This memory key already has a different value. Inspect it and correct its current version.');
        memory = existing ?? { id: randomUUID(), key: command.key, text: command.text, ...(command.projectId ? { projectId: command.projectId } : {}),
          certainty: command.certainty, sources: command.sources, version: 1, state: 'active',
          provenance: command.sources.length ? 'source' : 'user', createdAt: at, updatedAt: at, history: [],
          ...(command.pinned !== undefined ? { pinned: command.pinned } : {}) };
        if (existing && !existing.sources.length && command.sources.length) {
          memory = { ...existing, sources: command.sources, provenance: 'source', version: existing.version + 1, updatedAt: at,
            history: [...existing.history, { text: existing.text, certainty: existing.certainty, sources: existing.sources,
              pinned: existing.pinned, version: existing.version, at: existing.updatedAt }] };
        }
        if (command.reRemember) for (const t of tombstones) {
          this.store.delete('memory-tombstones', t.id);
          for (const conversation of t.conversations ?? []) {
            const remaining = (this.store.get<string[]>('memory-hidden-conversations', conversation) ?? []).filter(id => id !== t.id);
            if (remaining.length) this.store.set('memory-hidden-conversations', conversation, remaining);
            else this.store.delete('memory-hidden-conversations', conversation);
          }
        }
      } else {
        const prior = this.store.get<MemoryRecord>('memories', command.id);
        if (!prior || prior.projectId !== command.projectId) throw new Error('This memory is unavailable in the selected scope.');
        if (prior.version !== command.expectedVersion) throw new Error('This memory changed. Refresh it before editing.');
        if (prior.state !== 'active') throw new Error('This memory was forgotten. Use explicit re-remember to save it again.');
        const history = [...prior.history, { text: prior.text, certainty: prior.certainty, sources: prior.sources,
          pinned: prior.pinned, version: prior.version, at: prior.updatedAt }];
        if (command.action === 'forget') {
          suppressConversations = [...new Set([...suppressConversations, ...this.supportingConversations(prior.id)])];
          for (const conversation of suppressConversations) this.store.set('memory-hidden-conversations', conversation,
            [...new Set([...(this.store.get<string[]>('memory-hidden-conversations', conversation) ?? []), prior.id])]);
          this.store.set('memory-tombstones', prior.id, { id: prior.id, projectId: prior.projectId,
            facts: history.map(h => hash(normal(h.text))), sources: [...new Set(history.flatMap(h => h.sources.map(s => s.id)))],
            conversations: [...new Set(suppressConversations)] } satisfies Tombstone);
          // Retain identity and minimal suppression metadata, never old words in memory history or receipts.
          memory = { ...prior, text: '', key: 'Forgotten memory', sources: [], history: [], pinned: false,
            state: 'forgotten', version: prior.version + 1, updatedAt: at };
        } else {
          if (!this.allows({ id: prior.id, text: command.text, projectId: command.projectId, sourceIds: command.sources }))
            throw new Error('This was forgotten. Use explicit re-remember instead of a correction to restore it.');
          memory = { ...prior, text: command.text, certainty: command.certainty, sources: command.sources,
            ...(command.pinned !== undefined ? { pinned: command.pinned } : {}),
            provenance: command.sources.length ? 'source' : 'user', history, version: prior.version + 1, updatedAt: at };
        }
      }
      if (command.action !== 'forget') this.store.set('memory-source-conversations', memory.id,
        [...new Set([...this.supportingConversations(memory.id), ...suppressConversations])]);
      else this.store.delete('memory-source-conversations', memory.id);
      this.store.set('memories', memory.id, memory);
      this.store.set('memory-receipts', command.operationId, { fingerprint, id: memory.id });
      return memory;
    });
  }
}
