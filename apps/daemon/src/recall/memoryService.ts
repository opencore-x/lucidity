import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryCommandSchema, type MemoryRecord, type MemoryResult, type RecallReadResult } from '@lucidity/shared';
import { MemoryStore } from './memories.js';

type Sources = { read: (id: string, revision: string) => Promise<RecallReadResult>;
  authorize: () => void; project: (id: string) => Promise<void> };
const notice = 'Private memories on this computer. Unknown provenance is not verified evidence. Forget removes learned memory and suppresses its retained sources in recall; it does not erase original chats or context already sent to a provider. Start a fresh chat after forgetting previously supplied context.';

export class MemoryService {
  constructor(readonly store: MemoryStore, private sources: Sources, private root: string) { store.importLegacy(root); }
  private async evidence(memory: MemoryRecord): Promise<MemoryRecord> {
    if (memory.state === 'forgotten') return { ...memory, evidenceStatus: 'forgotten' };
    let status: MemoryRecord['evidenceStatus'] = memory.sources.length ? 'available' : 'unknown';
    if (!this.store.allows({ id: memory.id, text: memory.text, projectId: memory.projectId, sourceIds: memory.sources })) status = 'unavailable';
    for (const source of memory.sources) {
      const current = await this.sources.read(source.id, source.revision);
      if (current.status !== 'available') { status = current.status; break; }
      if (!this.store.allows(current.document)) { status = 'unavailable'; break; }
    }
    const latest = this.store.list(memory.projectId, true).find(m => m.id === memory.id);
    if (!latest || latest.version !== memory.version || latest.state !== 'active' ||
      !this.store.allows({ id: memory.id, text: memory.text, projectId: memory.projectId, sourceIds: memory.sources })) status = 'unavailable';
    return status === 'unavailable' || status === 'changed'
      ? { ...memory, text: '', history: [], evidenceStatus: status }
      : { ...memory, evidenceStatus: status };
  }
  async command(input: unknown): Promise<MemoryResult> {
    const command = MemoryCommandSchema.parse(input);
    this.sources.authorize();
    if (command.projectId) await this.sources.project(command.projectId);
    const suppressed: string[] = [];
    if (command.action === 'forget') {
      const prior = this.store.list(command.projectId).find(m => m.id === command.id);
      for (const source of [...(prior?.sources ?? []), ...(prior?.history.flatMap(h => h.sources) ?? [])]) {
        const result = await this.sources.read(source.id, source.revision);
        if (result.status === 'available' && result.document.conversationId) suppressed.push(result.document.conversationId);
      }
    }
    if (command.action !== 'list' && command.action !== 'forget') {
      for (const source of command.sources) {
        const result = await this.sources.read(source.id, source.revision);
        if (result.status !== 'available') throw new Error('A supporting source changed or is unavailable. Retrieve its current revision before saving.');
        const doc = result.document;
        if (doc.authority === 'derived' || doc.kind === 'memory' || doc.location.source?.kind === 'reply')
          throw new Error('Use original user statements or verified records, not an assistant summary or reply, as supporting evidence.');
        if (doc.projectId !== command.projectId && doc.projectId)
          throw new Error('Project evidence must remain in that project scope.');
      }
    }
    if (command.projectId) await this.sources.project(command.projectId);
    this.sources.authorize();
    const all = command.action === 'list' ? this.store.list(command.projectId, command.includeForgotten) : [this.store.mutate(command, suppressed)];
    const offset = command.action === 'list' ? command.offset : 0, limit = command.action === 'list' ? command.limit : 1;
    const memories = await Promise.all(all.slice(offset, offset + limit).map(m => this.evidence(m)));
    if (command.projectId) await this.sources.project(command.projectId);
    this.sources.authorize();
    let exportNotice = '';
    // Personal export is a regenerated view, never read back as authority. Project memory stays in its selected scope.
    if (!command.projectId) {
      try { await this.export(); } catch { exportNotice = ' The readable export could not be updated; the SQLite change is saved. Retry reading memory to regenerate it.'; }
    }
    return { memories, notice: notice + exportNotice, ...(all.length > offset + limit ? { nextOffset: offset + limit } : {}) };
  }
  async context(): Promise<string | undefined> {
    this.sources.authorize();
    const revision = this.store.revision();
    const records = await Promise.all(this.store.list().map(m => this.evidence(m)));
    this.sources.authorize();
    if (revision !== this.store.revision()) return undefined; // A concurrent correction/forget wins over this snapshot.
    const usable = records.filter(m => m.text && ['available', 'unknown'].includes(m.evidenceStatus!));
    return usable.length ? JSON.stringify(usable.map(m => ({ id: m.id, text: m.text, certainty: m.certainty,
      provenance: m.provenance, sources: m.sources, updatedAt: m.updatedAt }))) : undefined;
  }
  private async export() {
    const revision = this.store.revision();
    const records = await Promise.all(this.store.list().map(m => this.evidence(m)));
    this.sources.authorize();
    if (revision !== this.store.revision()) throw new Error('Memory changed while preparing the export.');
    mkdirSync(this.root, { recursive: true });
    const target = join(this.root, 'MEMORY.export.md'), temporary = target + '.tmp';
    const text = '# What Lucid remembers\n\nGenerated personal memory export. Edit through Lucidity memory controls; this file is not imported.\n\n' +
      records.map(m => `- ${m.text || '[Supporting source changed or unavailable]'} (${m.certainty}; ${m.evidenceStatus}; ${m.id}; v${m.version})`).join('\n') + '\n';
    writeFileSync(temporary, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, target);
  }
}
