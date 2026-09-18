import {
  type LocalSearchIndex,
  type IndexedDocument,
  findLiteralRange,
  isJournalRecordPath,
} from '@lucidity/shared';
import type { NotesBackend, VaultFile } from '../notes/types';

export interface NotesSearchState {
  version: number;
  indexing: boolean;
  total: number;
  pending: number;
  error?: string;
}
const fingerprint = (file: VaultFile) =>
  JSON.stringify([
    file.modifiedAt,
    file.size ?? null,
    file.revision ?? null,
    file.hasConflicts ?? false,
  ]);

/** No network requests. The backend alone owns provider I/O and account identity. */
export class NotesSearchController {
  private state: NotesSearchState = { version: 0, indexing: false, total: 0, pending: 0 };
  private listeners = new Set<() => void>();
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private epoch = 0;
  private scope = '';
  private files: VaultFile[] = [];
  private requested = new Map<string, number>();
  private running?: Promise<void>;
  private again = false;
  constructor(
    private backend: NotesBackend,
    private index: () => Promise<LocalSearchIndex>
  ) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.unsubscribe)
      this.unsubscribe =
        this.backend.subscribe?.((reason) => {
          if (reason === 'account') {
            this.epoch++;
            this.scope = '';
            this.files = [];
            this.requested.clear();
            this.publish({ indexing: true, pending: 0, total: 0 });
            // Clears only the disposable index, never the cloud vault.
            void this.index()
              .then((index) => index.clear())
              .catch(() => {});
          }
          clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            void this.refresh();
          }, 350);
        }) ?? (() => {});
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearTimeout(this.timer);
        this.unsubscribe?.();
        this.unsubscribe = undefined;
      }
    };
  };

  private publish(next: Partial<NotesSearchState>) {
    this.state = { ...this.state, ...next, version: this.state.version + 1 };
    this.listeners.forEach((listener) => listener());
  }

  refresh = (): Promise<void> => {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const work = this.reconcile();
    this.running = work.finally(() => {
      this.running = undefined;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    });
    return this.running;
  };

  private async reconcile() {
    const epoch = this.epoch;
    this.publish({ indexing: true, error: undefined });
    try {
      const scope = (await this.backend.scope?.()) ?? 'device';
      const index = await this.index();
      const files = this.backend.listFiles
        ? await this.backend.listFiles()
        : (await this.backend.list({ limit: 10000 })).map(
            (file): VaultFile => ({ ...file, kind: 'note' })
          );
      if (epoch !== this.epoch) return;
      if (this.scope && this.scope !== scope) {
        this.epoch++;
        this.scope = '';
        this.files = [];
        this.requested.clear();
        await index.clear();
        this.again = true;
        return;
      }
      this.scope = scope;
      // Journal's canonical records need their own adapter, not generic Notes
      // indexing of raw transcript and event variants.
      this.files = files.filter((file) => !isJournalRecordPath(file.path));
      const notes = this.files.filter((file) => file.kind === 'note');
      const previous = new Map(
        (await index.inventory(scope, 'note')).map((row) => [row.id, row.fingerprint])
      );
      const present = new Set(notes.map((file) => file.path));
      for (const id of previous.keys()) if (!present.has(id)) await index.remove(scope, 'note', id);
      let pending = 0;
      let completed = 0;
      for (const file of notes) {
        if (epoch !== this.epoch) return;
        const stamp = fingerprint(file);
        if (previous.get(file.path) === stamp) {
          this.requested.delete(file.path);
          continue;
        }
        // An old body must not appear as a hit after metadata says it changed.
        if (previous.has(file.path)) await index.remove(scope, 'note', file.path);
        if (file.downloaded === false || file.hasConflicts) {
          pending++;
          continue;
        }
        this.requested.delete(file.path);
        try {
          const note = await this.backend.read(file.path);
          if (epoch !== this.epoch) return;
          const document: IndexedDocument = {
            id: file.path,
            kind: 'note',
            path: file.path,
            title: note.title,
            body: note.content,
            revision: note.revision ?? '',
            fingerprint: stamp,
            modifiedAt: note.modifiedAt,
          };
          await index.put(scope, document);
        } catch {
          pending++;
        }
        if (++completed % 8 === 0) {
          this.publish({ pending, indexing: true, total: notes.length });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      if (epoch !== this.epoch) return;
      // Validate account again after potentially long indexing before publication.
      if (this.backend.scope && (await this.backend.scope()) !== scope) {
        this.epoch++;
        this.scope = '';
        this.files = [];
        await index.clear();
        this.again = true;
        return;
      }
      for (const path of this.requested.keys()) if (!present.has(path)) this.requested.delete(path);
      const now = Date.now();
      const active = [...this.requested.values()].filter((at) => now - at < 30_000).length;
      const downloads = notes
        .filter(
          (file) =>
            file.downloaded === false &&
            !file.hasConflicts &&
            (!this.requested.has(file.path) || now - this.requested.get(file.path)! >= 30_000)
        )
        .sort((a, b) => (this.requested.get(a.path) ?? 0) - (this.requested.get(b.path) ?? 0))
        .slice(0, Math.max(0, 8 - active))
        .map((file) => file.path);
      if (downloads.length && this.backend.requestDownloads) {
        try {
          await this.backend.requestDownloads(downloads);
          downloads.forEach((path) => this.requested.set(path, now));
        } catch {
          /* Metadata remains incomplete; retry when the user returns. */
        }
      }
      this.publish({ pending, total: notes.length, indexing: false, error: undefined });
    } catch {
      if (epoch === this.epoch) {
        this.scope = '';
        this.files = [];
        this.publish({ indexing: false, error: 'Search could not open this vault. Try again.' });
      }
    }
  }

  search = async (input: string): Promise<VaultFile[]> => {
    const query = input.trim().slice(0, 200);
    const epoch = this.epoch;
    const scope = this.scope;
    if (!query || !scope) return [];
    if (this.backend.scope && (await this.backend.scope()) !== scope) {
      void this.refresh();
      return [];
    }
    const index = await this.index();
    const indexed = await index.search(scope, 'note', query, 100);
    if (epoch !== this.epoch || scope !== this.scope) return [];
    const byPath = new Map(this.files.map((file) => [file.path, file]));
    const hits = indexed.flatMap((hit) => {
      const file = byPath.get(hit.path);
      return file ? [{ ...file, searchMatch: hit.match }] : [];
    });
    const matched = new Set(hits.map((hit) => hit.path));
    const names = this.files.filter(
      (file) =>
        !matched.has(file.path) &&
        (findLiteralRange(file.path, query) || findLiteralRange(file.title, query))
    );
    return [...hits, ...names].slice(0, 100);
  };
}
