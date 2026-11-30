import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryCommandSchema, type MemoryRecord, type MemoryResult, type RecallReadResult, type RecallDocument } from '@lucidity/shared';
import { MemoryStore } from './memories.js';
import { selectMemories } from './memorySelection.js';

type Sources = { read: (id: string, revision: string) => Promise<RecallReadResult>;
  current?: (requestId: string) => RecallDocument[];
  authorize: () => void; project: (id: string) => Promise<void> };
const notice = 'Private memories on this computer. Unknown provenance is not verified evidence. Forget removes learned memory and suppresses its retained sources in recall; it does not erase original chats or context already sent to a provider. Start a fresh chat after forgetting previously supplied context.';

export class MemoryService {
  private lookups = 0;
  private readonly activityListeners = new Set<(checking: boolean) => void>();
  constructor(readonly store: MemoryStore, private sources: Sources, private root: string, private budgetMs = 1500) { store.importLegacy(root); }
  subscribeActivity(listener: (checking: boolean) => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }
  private async lookup<T>(read: () => Promise<T>): Promise<T> {
    const first = ++this.lookups === 1;
    try {
      if (first) for (const listener of this.activityListeners) listener(true);
      return await read();
    } finally {
      if (--this.lookups === 0) for (const listener of this.activityListeners) listener(false);
    }
  }
  private async bounded<T>(work: Promise<T>, fallback: T): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([work.catch(() => fallback), new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), this.budgetMs);
    })]); } finally { clearTimeout(timer); }
  }
  private async evidence(memory: MemoryRecord, originals?: RecallDocument[]): Promise<MemoryRecord> {
    if (memory.state === 'forgotten') return { ...memory, evidenceStatus: 'forgotten' };
    let status: MemoryRecord['evidenceStatus'] = memory.sources.length ? 'available' : 'unknown';
    if (!this.store.allows({ id: memory.id, text: memory.text, projectId: memory.projectId, sourceIds: memory.sources })) status = 'unavailable';
    for (const source of memory.sources) {
      const current = await this.bounded(this.sources.read(source.id, source.revision),
        { status: 'unavailable', message: 'Source verification timed out or failed.' } as RecallReadResult);
      if (current.status !== 'available') { status = current.status; break; }
      if (!this.store.allows(current.document)) { status = 'unavailable'; break; }
      originals?.push(current.document);
    }
    const latest = this.store.list(memory.projectId, true).find(m => m.id === memory.id);
    if (!latest || latest.version !== memory.version || latest.state !== 'active' ||
      !this.store.allows({ id: memory.id, text: memory.text, projectId: memory.projectId, sourceIds: memory.sources })) status = 'unavailable';
    return status === 'unavailable' || status === 'changed'
      ? { ...memory, text: '', history: [], evidenceStatus: status }
      : { ...memory, evidenceStatus: status };
  }
  async command(input: unknown, requestId?: string): Promise<MemoryResult> {
    const command = MemoryCommandSchema.parse(input);
    this.sources.authorize();
    if (command.projectId) await this.sources.project(command.projectId);
    return command.action === 'list' ? this.lookup(() => this.runCommand(command, requestId)) : this.runCommand(command, requestId);
  }
  private async runCommand(command: ReturnType<typeof MemoryCommandSchema.parse>, requestId?: string): Promise<MemoryResult> {
    const suppressed: string[] = [];
    if (command.action === 'forget') {
      const prior = this.store.list(command.projectId).find(m => m.id === command.id);
      for (const source of [...(prior?.sources ?? []), ...(prior?.history.flatMap(h => h.sources) ?? [])]) {
        const result = await this.bounded(this.sources.read(source.id, source.revision),
          { status: 'unavailable', message: 'Source verification failed.' } as RecallReadResult);
        if (result.status === 'available' && result.document.conversationId) suppressed.push(result.document.conversationId);
      }
    }
    if (command.action !== 'list' && command.action !== 'forget') {
      if (!command.sources.length && requestId && this.sources.current) {
        const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
        const quote = command.currentSourceQuote;
        const candidates = this.sources.current(requestId).filter(doc => doc.authority === 'original' && doc.speaker === 'user' &&
          (quote ? doc.text.includes(quote) : normalize(doc.text.replace(/^(?:please\s+)?remember(?:\s+that)?[\s:,]+/i, '')) === normalize(command.text)));
        // An explicit quote selects an original, but is not a semantic proof of the model's paraphrase.
        // Never attach a generic latest request (such as "remember that") to an earlier fact.
        if (candidates.length === 1) command.sources = [{ id: candidates[0]!.id, revision: candidates[0]!.revision }];
      }
      if (!command.sources.length && (command.currentSourceQuote || (requestId && this.sources.current)))
        throw new Error('No unique supporting original was found in this active user turn. Supply currentSourceQuote with an exact supporting quote, or retrieve the original earlier source.');
      for (const source of command.sources) {
        const result = await this.sources.read(source.id, source.revision);
        if (result.status !== 'available') throw new Error('A supporting source changed or is unavailable. Retrieve its current revision before saving.');
        const doc = result.document;
        if (doc.authority === 'derived' || doc.kind === 'memory' || doc.speaker === 'assistant' || doc.location.source?.kind === 'reply')
          throw new Error('Use original user statements or verified records, not an assistant summary or reply, as supporting evidence.');
        if (doc.projectId !== command.projectId && doc.projectId)
          throw new Error('Project evidence must remain in that project scope.');
        if (doc.conversationId) suppressed.push(doc.conversationId);
      }
    }
    if (command.projectId) await this.sources.project(command.projectId);
    this.sources.authorize();
    const all = command.action === 'list' ? this.store.list(command.projectId, command.includeForgotten) : [this.store.mutate(command, suppressed)];
    const revision = this.store.revision();
    const offset = command.action === 'list' ? command.offset : 0, limit = command.action === 'list' ? command.limit : 1;
    const memories = await Promise.all(all.slice(offset, offset + limit).map(m => this.evidence(m)));
    if (command.projectId) await this.sources.project(command.projectId);
    this.sources.authorize();
    let exportNotice = '';
    // Personal export is a regenerated view, never read back as authority. Project memory stays in its selected scope.
    if (!command.projectId) {
      try { await this.export(); } catch { exportNotice = ' The readable export could not be updated; the SQLite change is saved. Retry reading memory to regenerate it.'; }
    }
    this.sources.authorize();
    if (command.projectId) await this.sources.project(command.projectId);
    this.sources.authorize();
    if (revision !== this.store.revision()) throw new Error('Memory changed while reading. Refresh before using this result.');
    return { memories, notice: notice + exportNotice, ...(all.length > offset + limit ? { nextOffset: offset + limit } : {}) };
  }
  async context(query?: string, projectId?: string): Promise<string | undefined> {
    this.sources.authorize();
    if (projectId) await this.sources.project(projectId);
    return this.lookup(() => this.selectContext(query, projectId));
  }
  private async selectContext(query?: string, projectId?: string): Promise<string | undefined> {
    const revision = this.store.revision();
    // Context is a bounded selection; the paginated memory tools expose the rest.
    const eligible = [...this.store.list(), ...(projectId ? this.store.list(projectId) : [])]
      .filter(m => this.store.allows({ id: m.id, text: m.text, projectId: m.projectId, sourceIds: m.sources }));
    const ranked = selectMemories(eligible, query);
    const selected = ranked.slice(0, 50);
    const records = await Promise.all(selected.map(async ({ memory: m, reason }) => {
      const originals: RecallDocument[] = [];
      const memory = await this.bounded<MemoryRecord | undefined>(this.evidence(m, originals), undefined);
      return { memory, originals, reason };
    }));
    if (projectId) await this.sources.project(projectId);
    this.sources.authorize();
    if (revision !== this.store.revision()) return undefined; // A concurrent correction/forget wins over this snapshot.
    const usable = records.filter((r): r is typeof r & { memory: MemoryRecord } =>
      !!r.memory?.text && ['available', 'unknown'].includes(r.memory.evidenceStatus!));
    return usable.length ? JSON.stringify({ coverage: query?.trim()
        ? 'Pinned preferences and memories that match this question. Unrelated memories are left out, not absent. Source checks are bounded, not complete.'
        : 'Pinned preferences and the most recent memories, because there was no question to match. Source checks are bounded, not complete.',
      scope: { personal: true, ...(projectId ? { projectId } : {}) },
      omittedRecords: eligible.length - usable.length,
      omittedPinnedRecords: eligible.filter(m => m.pinned && !usable.some(u => u.memory.id === m.id)).length,
      continuation: 'Use read_memory for more records or an explicit project scope.',
      memories: usable.map(({ memory: m, originals, reason }) => ({ id: m.id, text: m.text, selectedBecause: reason, certainty: m.certainty, pinned: m.pinned,
        projectId: m.projectId, evidenceStatus: m.evidenceStatus,
        provenance: m.provenance, sources: originals.map(doc => ({ id: doc.id, revision: doc.revision,
          authority: doc.authority, kind: doc.kind, speaker: doc.speaker,
          repoId: doc.repoId, projectId: doc.projectId, recordedAt: doc.recordedAt, savedAt: doc.savedAt,
          excerpt: doc.text.slice(0, 700), excerptTruncated: doc.text.length > 700 })), updatedAt: m.updatedAt })) }) : undefined;
  }
  private async export() {
    const revision = this.store.revision();
    const snapshot = this.store.list();
    const unavailable = snapshot.map(m => ({ ...m, text: '', evidenceStatus: 'unavailable' as const }));
    const records = await this.bounded(Promise.all(snapshot.map(m => this.evidence(m))), unavailable);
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
