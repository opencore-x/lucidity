/** Local-only search. Adapters supply SQLite; no network or filesystem dependency. */
export interface SearchDatabase {
  exec(sql: string): Promise<unknown>;
  run(sql: string, params: (string | number | null)[]): Promise<unknown>;
  all<T>(sql: string, params: (string | number | null)[]): Promise<T[]>;
}

export interface IndexedDocument {
  id: string;
  kind: 'note' | 'journal';
  path: string;
  title: string;
  body: string;
  revision: string;
  fingerprint: string;
  modifiedAt: number;
}

export interface ContentMatch {
  query: string;
  excerpt: string;
  anchor: string;
  start: number;
  end: number;
  line: number;
  revision: string;
}

export interface IndexedSearchHit extends IndexedDocument {
  match: ContentMatch;
}

/** Return original UTF-16 offsets even when lowercasing changes string length. */
export function findLiteralRange(
  text: string,
  query: string,
): { start: number; end: number } | null {
  if (!query) return null;
  const folded = text.toLowerCase();
  const start = folded.indexOf(query.toLowerCase());
  if (start < 0) return null;
  const end = start + query.toLowerCase().length;
  let sourceOffset = 0;
  let foldedOffset = 0;
  let sourceStart = -1;
  for (const character of text) {
    const length = character.toLowerCase().length;
    if (sourceStart < 0 && foldedOffset + length > start)
      sourceStart = sourceOffset;
    sourceOffset += character.length;
    foldedOffset += length;
    if (foldedOffset >= end) return { start: sourceStart, end: sourceOffset };
  }
  return null;
}

export function contentMatch(
  document: IndexedDocument,
  query: string,
): ContentMatch {
  const range = findLiteralRange(document.body, query);
  const text = range ? document.body : document.title + '\n' + document.path;
  const found = range ?? findLiteralRange(text, query) ?? { start: 0, end: 0 };
  const from = Math.max(0, found.start - 55);
  const to = Math.min(text.length, Math.max(found.end + 90, from + 140));
  return {
    query,
    excerpt:
      (from ? '…' : '') +
      text.slice(from, to).replace(/\s+/g, ' ') +
      (to < text.length ? '…' : ''),
    anchor: range ? document.body.slice(range.start, range.end) : '',
    start: range?.start ?? -1,
    end: range?.end ?? -1,
    line: range ? document.body.slice(0, range.start).split('\n').length : 0,
    revision: document.revision,
  };
}

/** Exact literal matching, including punctuation. Trigrams accelerate longer queries. */
export class LocalSearchIndex {
  private tail: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> | undefined;
  private trigrams = false;
  constructor(private readonly db: SearchDatabase) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private initialize(): Promise<void> {
    return (this.ready ??= (async () => {
      await this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS vault_search_v1 (
          scope TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
          path TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
          revision TEXT NOT NULL, fingerprint TEXT NOT NULL,
          modifiedAt REAL NOT NULL, search TEXT NOT NULL,
          UNIQUE(scope,kind,id)
        );
        CREATE INDEX IF NOT EXISTS vault_search_scope ON vault_search_v1(scope,kind);
      `);
      try {
        await this.db
          .exec(`CREATE VIRTUAL TABLE IF NOT EXISTS vault_search_fts_v1
          USING fts5(search, content='vault_search_v1', content_rowid='rowid',
          tokenize='trigram case_sensitive 1');`);
        const triggers = await this.db.all<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type='trigger' AND name='vault_search_insert_v1'",
          [],
        );
        await this.db.exec(`
          CREATE TRIGGER IF NOT EXISTS vault_search_insert_v1 AFTER INSERT ON vault_search_v1 BEGIN
            INSERT INTO vault_search_fts_v1(rowid,search) VALUES(new.rowid,new.search);
          END;
          CREATE TRIGGER IF NOT EXISTS vault_search_delete_v1 AFTER DELETE ON vault_search_v1 BEGIN
            INSERT INTO vault_search_fts_v1(vault_search_fts_v1,rowid,search) VALUES('delete',old.rowid,old.search);
          END;
          CREATE TRIGGER IF NOT EXISTS vault_search_update_v1 AFTER UPDATE ON vault_search_v1 BEGIN
            INSERT INTO vault_search_fts_v1(vault_search_fts_v1,rowid,search) VALUES('delete',old.rowid,old.search);
            INSERT INTO vault_search_fts_v1(rowid,search) VALUES(new.rowid,new.search);
          END;
        `);
        if (!triggers.length)
          await this.db.exec(
            "INSERT INTO vault_search_fts_v1(vault_search_fts_v1) VALUES('rebuild');",
          );
        this.trigrams = true;
      } catch (error) {
        // Older SQLite builds still provide complete literal search. Never hide
        // unrelated disk/corruption failures behind a silent in-memory fallback.
        const message = error instanceof Error ? error.message : String(error);
        if (!/no such (module: fts5|tokenizer: trigram)/i.test(message))
          throw error;
      }
    })().catch((error) => {
      this.ready = undefined;
      throw error;
    }));
  }

  put(scope: string, document: IndexedDocument): Promise<void> {
    return this.serial(async () => {
      await this.initialize();
      const d = document;
      await this.db.run(
        `INSERT INTO vault_search_v1
        (scope,kind,id,path,title,body,revision,fingerprint,modifiedAt,search)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,kind,id) DO UPDATE SET
        path=excluded.path,title=excluded.title,body=excluded.body,
        revision=excluded.revision,fingerprint=excluded.fingerprint,
        modifiedAt=excluded.modifiedAt,search=excluded.search`,
        [
          scope,
          d.kind,
          d.id,
          d.path,
          d.title,
          d.body,
          d.revision,
          d.fingerprint,
          d.modifiedAt,
          (d.title + '\n' + d.path + '\n' + d.body).toLowerCase(),
        ],
      );
    });
  }

  inventory(scope: string, kind: IndexedDocument['kind']) {
    return this.serial(async () => {
      await this.initialize();
      return this.db.all<Pick<IndexedDocument, 'id' | 'fingerprint'>>(
        'SELECT id,fingerprint FROM vault_search_v1 WHERE scope=? AND kind=?',
        [scope, kind],
      );
    });
  }

  remove(
    scope: string,
    kind: IndexedDocument['kind'],
    id: string,
  ): Promise<void> {
    return this.serial(async () => {
      await this.initialize();
      await this.db.run(
        'DELETE FROM vault_search_v1 WHERE scope=? AND kind=? AND id=?',
        [scope, kind, id],
      );
    });
  }

  clear(scope?: string): Promise<void> {
    return this.serial(async () => {
      await this.initialize();
      if (scope)
        await this.db.run('DELETE FROM vault_search_v1 WHERE scope=?', [scope]);
      else await this.db.exec('DELETE FROM vault_search_v1;');
      await this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    });
  }

  search(
    scope: string,
    kind: IndexedDocument['kind'],
    input: string,
    limit = 100,
    offset = 0,
  ): Promise<IndexedSearchHit[]> {
    return this.serial(async () => {
      await this.initialize();
      const query = input.trim().slice(0, 200);
      if (!query) return [];
      const folded = query.toLowerCase();
      const fts = this.trigrams && Array.from(folded).length >= 3;
      const rows = await this.db.all<IndexedDocument>(
        `SELECT d.id,d.kind,d.path,d.title,d.body,
        d.revision,d.fingerprint,d.modifiedAt FROM vault_search_v1 d
        ${fts ? 'JOIN vault_search_fts_v1 f ON f.rowid=d.rowid' : ''}
        WHERE d.scope=? AND d.kind=? AND ${fts ? 'f.search MATCH ?' : 'instr(d.search,?)>0'}
        ORDER BY CASE WHEN lower(d.title)=? THEN 0 WHEN instr(lower(d.title),?)>0 THEN 1 ELSE 2 END,
        d.modifiedAt DESC,d.path LIMIT ? OFFSET ?`,
        [
          scope,
          kind,
          fts ? '"' + folded.replace(/"/g, '""') + '"' : folded,
          folded,
          folded,
          Math.min(200, Math.max(1, limit)),
          Math.min(100000, Math.max(0, offset)),
        ],
      );
      return rows.map((document) => ({
        ...document,
        match: contentMatch(document, query),
      }));
    });
  }
}
