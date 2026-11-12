import { realpathSync, statSync } from 'node:fs';
import { sep } from 'node:path';
import { readNote, resolveInVault, searchNotes, privateJournalBackend } from '@lucidity/notes';
import { isJournalRecordPath, type RecallDocument, type RecallQuery, type RecallResult } from '@lucidity/shared';
import { checked, document, hit, sourceLocator, type Locator } from './documents.js';

type Request = <T>(path: string) => Promise<T>;
type Backend = Awaited<ReturnType<typeof privateJournalBackend>>;
type Segment = { id: string; capturedAt: string | Date; transcript: string; correctedTranscript: string | null; conflicts?: unknown[] };
type Day = { localDate: string; segments: Segment[] };

/** Reuses the vault and corrected Journal adapters; personal evidence never inherits a project grant. */
export class PersonalRecall {
  constructor(private request: Request, private root?: string,
    private backend: () => Promise<Backend> = () => privateJournalBackend(request, root)) {}

  private note(path: string): RecallDocument {
    if (!this.root) throw new Error('No notes vault connected.');
    // Search ignores symlinks and hidden records. Direct source reads enforce the same boundary.
    if (path.split('/').some(p => p.startsWith('.')) || isJournalRecordPath(path)) throw new Error('Not a readable note.');
    if (/^MEMORY(?:\.export)?\.md$/i.test(path)) throw new Error('Read structured memory through its dedicated controls.');
    const root = realpathSync(this.root), target = realpathSync(resolveInVault(root, path));
    if (!target.startsWith(root + sep) || !statSync(target).isFile()) throw new Error('Note is outside the vault.');
    const note = readNote(root, path);
    return document({ kind: 'note', entityId: path }, note.title, note.content, note.mtime);
  }
  noteSource(path: string, revision: string, vaultPath: string) {
    try {
      if (!this.root || realpathSync(this.root) !== realpathSync(vaultPath)) return checked(undefined, revision);
      return checked(this.note(path), revision);
    } catch { return checked(undefined, revision); }
  }
  private async day(date: string, backend: Backend): Promise<Day | null> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid journal date.');
    return backend ? backend.day(date) : this.request<Day>(`/api/journal/days/${encodeURIComponent(date)}`);
  }
  private journal(locator: Locator, day: Day | null): RecallDocument | undefined {
    const segment = day?.segments.find(s => s.id === locator.parentId && !s.conflicts?.length);
    if (!segment) return undefined;
    const recordedAt = new Date(segment.capturedAt).toISOString();
    return document(locator, `Journal ${day!.localDate}`, { segmentId: segment.id, localDate: day!.localDate,
      capturedAt: recordedAt, transcript: segment.correctedTranscript ?? segment.transcript }, recordedAt);
  }
  async read(id: string, revision: string) {
    try {
      const locator = sourceLocator(id);
      if (locator.projectId) return checked(undefined, revision);
      if (locator.kind === 'note') return checked(this.note(locator.entityId), revision);
      if (locator.kind !== 'journal') return checked(undefined, revision);
      const backend = await this.backend();
      let doc = this.journal(locator, await this.day(locator.entityId, backend));
      if (await this.backend() !== backend) throw new Error('Journal storage changed during recall.');
      if (backend) doc = this.journal(locator, await this.day(locator.entityId, backend));
      return checked(doc, revision);
    } catch { return checked(undefined, revision); }
  }
  async search(source: 'notes' | 'journal', query: RecallQuery): Promise<RecallResult> {
    if (query.projectId || query.repoId || query.conversationId) return { hits: [], coverage: [{ source, status: 'unavailable',
      detail: 'These are personal sources. Search them explicitly without a project/repository filter; no association or shared-project access is inferred.' }] };
    try {
      if (source === 'notes') {
        if (!this.root || !statSync(this.root).isDirectory()) throw new Error('No notes vault connected.');
        // The existing search counts matching lines. Preserve that cursor even when several lines belong to one note.
        const matches = searchNotes(this.root, query.query, { limit: query.offset + query.limit + 1 });
        const paths = [...new Set(matches.slice(query.offset, query.offset + query.limit).map(m => m.path))];
        const docs: RecallDocument[] = [];
        for (const path of paths) {
          try { const doc = this.note(path); if ((doc.text + path).toLowerCase().includes(query.query.toLowerCase())) docs.push(doc); }
          catch { /* Coverage below explicitly excludes unreadable or pending files. */ }
        }
        return { hits: docs.map(d => hit(d, [query.query.toLowerCase()])),
          ...(matches.length > query.offset + query.limit ? { nextOffset: query.offset + query.limit } : {}),
          coverage: [{ source, status: 'partial', detail: 'Readable downloaded notes only. Hidden files, symlinks and Journal records are excluded. Missing or still-downloading files are not proof of absence. Pagination counts matching lines.' }] };
      }
      const backend = await this.backend();
      const page = backend
        ? await backend.search(query.query, query.limit + 1, query.offset).then(rows => ({
          matches: rows.map(r => ({ segmentId: r.id, localDate: r.path })), nextOffset: rows.length > query.limit ? query.offset + query.limit : null }))
        : await this.request<{ matches: { segmentId: string; localDate: string }[]; nextOffset: number | null }>(
          `/api/journal/search?${new URLSearchParams({ q: query.query, limit: String(query.limit), offset: String(query.offset) })}`);
      const days = new Map<string, Day | null>();
      for (const date of new Set(page.matches.slice(0, query.limit).map(m => m.localDate))) days.set(date, await this.day(date, backend));
      const current = await this.backend();
      if (current !== backend) throw new Error('Journal storage changed during recall.');
      if (current) for (const date of days.keys()) days.set(date, await this.day(date, current));
      const documents = page.matches.slice(0, query.limit).map(m => this.journal({ kind: 'journal', entityId: m.localDate, parentId: m.segmentId }, days.get(m.localDate) ?? null))
        .filter((d): d is RecallDocument => !!d && d.text.toLowerCase().includes(query.query.toLowerCase()));
      const pending = current?.getSnapshot().pending ?? 0;
      return { hits: documents.map(d => hit(d, [query.query.toLowerCase()])),
        ...(page.nextOffset != null ? { nextOffset: page.nextOffset } : {}), coverage: [{ source, status: pending || documents.length < Math.min(query.limit, page.matches.length) ? 'partial' : 'available',
          detail: pending ? 'Some private Journal files are still downloading. Conflicting corrections and unavailable captures are omitted.'
            : 'Current corrected transcripts across saved dates. Conflicting corrections, deleted or changed captures are omitted; search again after corrections.' }] };
    } catch {
      return { hits: [], coverage: [{ source, status: 'unavailable', detail: 'This personal source could not be read. Check the connected vault, downloads and API access. Unavailable does not mean no matching entries exist.' }] };
    }
  }
}
