export type WriteMode = 'create' | 'append' | 'overwrite';

export interface NoteSummary {
  /** Path relative to the vault root, posix-style. */
  path: string;
  title: string;
  /** Last-modified time, ms since epoch. */
  modifiedAt: number;
  /** Opaque revision from a coordinated backend; used to protect concurrent edits. */
  revision?: string;
}

export interface VaultFile extends NoteSummary {
  kind: 'note' | 'document';
  size?: number;
  uploadError?: boolean;
  hasConflicts?: boolean;
  downloaded?: boolean;
  searchMatch?: import('@lucidity/shared').ContentMatch;
}

export interface VaultImportResult {
  file?: VaultFile;
  error?: string;
}

export interface NoteContent extends NoteSummary {
  frontmatter: Record<string, unknown>;
  body: string;
  /** Raw file contents (frontmatter + body). */
  content: string;
}

export interface SearchHit {
  path: string;
  /** 1-based line number. */
  line: number;
  snippet: string;
}

/**
 * The mobile notes vault contract. Implemented today by a local app-sandbox
 * stub (`expo-file-system`) so the UI is buildable without iCloud; the native
 * iCloud-container module will implement the SAME interface later, so swapping
 * the backend leaves every screen untouched. All methods are async so a
 * coordinated (iCloud) backend fits the same shape.
 */
export interface NotesBackend {
  prepareArtifact?(artifact: import('@lucidity/shared').Artifact): Promise<import('../../modules/icloud-vault/src/ICloudVault.types').ArtifactPreview>;
  presentArtifact?(artifact: import('@lucidity/shared').Artifact, action: 'preview' | 'export'): Promise<void>;
  releaseArtifact?(uri: string): Promise<void>;
  storage?: 'icloud' | 'device';
  scope?(): Promise<string>;
  requestDownloads?(paths: string[]): Promise<void>;
  listFiles?(): Promise<VaultFile[]>;
  importFiles?(folder: string): Promise<VaultImportResult[]>;
  presentDocument?(path: string, action: 'preview' | 'export'): Promise<void>;
  list(opts?: { limit?: number }): Promise<NoteSummary[]>;
  read(path: string): Promise<NoteContent>;
  /** Explicit single-note deletion; revision must match the note being confirmed. */
  remove(path: string, expectedRevision: string): Promise<void>;
  /** `create` (default) refuses to clobber; `append` adds to the end; `overwrite` replaces. */
  write(
    path: string,
    content: string,
    mode?: WriteMode,
    expectedRevision?: string
  ): Promise<NoteSummary>;
  /** Surgical find/replace; throws if `oldString` is absent or (without `replaceAll`) not unique. */
  edit(
    path: string,
    oldString: string,
    newString: string,
    replaceAll?: boolean
  ): Promise<NoteSummary>;
  search(query: string, opts?: { limit?: number }): Promise<SearchHit[]>;
  subscribe?(listener: (reason: 'files' | 'account') => void): () => void;
}
