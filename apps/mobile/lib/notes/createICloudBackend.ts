import { noteTitle, parseFrontmatter, isJournalRecordPath } from '@lucidity/shared';
import type {
  VaultEntry,
  VaultNote,
  VaultImportResult,
  ArtifactPreview,
} from '../../modules/icloud-vault/src/ICloudVault.types';
import type { NotesBackend, SearchHit, VaultFile } from './types';

export interface NativeVault {
  prepareArtifact?(path: string, id: string, size: number): Promise<ArtifactPreview>;
  presentArtifact?(path: string, id: string, size: number, share: boolean): Promise<void>;
  releaseArtifact?(uri: string): Promise<void>;
  scope?(): Promise<string>;
  requestDownloads?(paths: string[]): Promise<boolean>;
  list(limit: number): Promise<VaultEntry[]>;
  listDocuments(): Promise<VaultEntry[]>;
  importDocuments(folder: string): Promise<VaultImportResult[]>;
  presentDocument(path: string, share: boolean): Promise<void>;
  read(path: string): Promise<VaultNote>;
  /** Optional for compatibility with older installed native clients. */
  remove?(path: string, revision: string): Promise<boolean>;
  write(
    path: string,
    content: string,
    mode: 'create' | 'append' | 'overwrite',
    revision: string | null
  ): Promise<VaultEntry & { revision: string }>;
  addListener(
    event: 'onChange',
    listener: (event: { reason: 'files' | 'account' }) => void
  ): { remove(): void };
}

const filename = (path: string) => path.split('/').pop() ?? path;
const ordinaryNote = (path: string) => {
  if (isJournalRecordPath(path))
    throw new Error('Use Journal to read or change its managed records.');
};

function asFile(entry: VaultEntry): VaultFile {
  const kind = entry.path.toLowerCase().endsWith('.md') ? 'note' : 'document';
  return {
    ...entry,
    kind,
    title: kind === 'note' ? noteTitle('', filename(entry.path)) : filename(entry.path),
  };
}

function attachmentFailure(error: unknown): never {
  // Expo adds the Swift exception name and source location to its message.
  // Keep the actionable vault reason on the card, without native diagnostics.
  if (error instanceof Error && error.message.startsWith('ICloudVaultException: '))
    throw new Error(error.message.replace(/^ICloudVaultException: /, '').replace(/\s+\(at ICloudVault\/[^)]+\)$/, ''));
  throw error;
}

/** No network client here: iOS owns file transport. Keep the bridge injectable
 * so concurrent-write and unavailable-backend behavior can be tested in Node. */
export function createICloudBackend(native: NativeVault | null): NotesBackend {
  let legacyScope = 'legacy-' + Math.random().toString(36).slice(2);
  function module(): NativeVault {
    if (!native)
      throw new Error(
        'This build cannot open your iCloud vault. Install the latest native Lucidity build.'
      );
    return native;
  }

  const backend: NotesBackend = {
    storage: 'icloud',
    async prepareArtifact(artifact) {
      const vault = module();
      if (!vault.prepareArtifact) throw new Error('Install the latest native Lucidity build to open chat attachments.');
      return vault.prepareArtifact(artifact.path, artifact.id, artifact.size).catch(attachmentFailure);
    },
    async presentArtifact(artifact, action) {
      const vault = module();
      if (!vault.presentArtifact) throw new Error('Install the latest native Lucidity build to open chat attachments.');
      await vault.presentArtifact(artifact.path, artifact.id, artifact.size, action === 'export').catch(attachmentFailure);
    },
    async releaseArtifact(uri) { await module().releaseArtifact?.(uri); },
    async scope() {
      if (module().scope) return 'icloud:' + (await module().scope!());
      // A legacy binary rebuilds on launch and verifies iCloud availability
      // before exposing cached results. A new binary has a stable native scope.
      await module().list(0);
      return legacyScope;
    },
    async requestDownloads(paths) {
      if (module().requestDownloads) await module().requestDownloads!(paths);
    },
    async listFiles() {
      return (await module().listDocuments())
        .filter((entry) => !isJournalRecordPath(entry.path))
        .map(asFile);
    },
    async importFiles(folder) {
      ordinaryNote(folder);
      return (await module().importDocuments(folder)).map(({ entry, error }) => ({
        ...(entry ? { file: asFile(entry) } : {}),
        ...(error ? { error } : {}),
      }));
    },
    async presentDocument(path, action) {
      ordinaryNote(path);
      await module().presentDocument(path, action === 'export');
    },
    async list(opts) {
      const entries = (await module().list(10000))
        .filter((entry) => !isJournalRecordPath(entry.path))
        .slice(0, opts?.limit ?? 100);
      return entries.map((entry) => ({ ...entry, title: noteTitle('', filename(entry.path)) }));
    },
    async read(path) {
      ordinaryNote(path);
      const note = await module().read(path);
      const { data, body } = parseFrontmatter(note.content);
      return { ...note, title: noteTitle(note.content, filename(path)), frontmatter: data, body };
    },
    async remove(path, expectedRevision) {
      ordinaryNote(path);
      const vault = module();
      if (!vault.remove)
        throw new Error('Install the latest native Lucidity build to delete notes.');
      if (!expectedRevision) throw new Error('Reopen this note before deleting it.');
      await vault.remove(path, expectedRevision);
    },
    async write(path, content, mode = 'create', expectedRevision) {
      ordinaryNote(path);
      const entry = await module().write(path, content, mode, expectedRevision ?? null);
      return { ...entry, title: noteTitle(content, filename(path)) };
    },
    async edit(path, oldString, newString, replaceAll = false) {
      if (!oldString) throw new Error('The text to replace cannot be empty.');
      const note = await backend.read(path);
      const count = note.content.split(oldString).length - 1;
      if (count === 0) throw new Error('The text to replace was not found.');
      if (!replaceAll && count > 1)
        throw new Error('The text appears more than once; include more context.');
      const content = replaceAll
        ? note.content.split(oldString).join(newString)
        : note.content.replace(oldString, () => newString);
      return backend.write(path, content, 'overwrite', note.revision);
    },
    async search(query, opts) {
      const needle = query.trim().toLowerCase();
      if (!needle) return [];
      const limit = opts?.limit ?? 20;
      const hits: SearchHit[] = [];
      // A search must not silently download the entire vault. Only available
      // files are searched; the mobile UI currently has no vault-search surface.
      for (const entry of await module().list(10000)) {
        if (isJournalRecordPath(entry.path)) continue;
        if (hits.length >= limit) break;
        if (!entry.downloaded) continue;
        const note = await backend.read(entry.path);
        for (const [index, line] of note.content.split(/\r?\n/).entries()) {
          if (hits.length >= limit) break;
          if (line.toLowerCase().includes(needle))
            hits.push({ path: entry.path, line: index + 1, snippet: line.trim().slice(0, 200) });
        }
      }
      return hits;
    },
    subscribe(listener) {
      if (!native) return () => {};
      const subscription = native.addListener('onChange', ({ reason }) => {
        if (reason === 'account') legacyScope = 'legacy-' + Math.random().toString(36).slice(2);
        listener(reason);
      });
      return () => subscription.remove();
    },
  };
  return backend;
}
