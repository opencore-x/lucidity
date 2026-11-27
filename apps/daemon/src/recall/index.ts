import { recallTerms, type RecallDocument, type RecallQuery, type RecallResult } from '@lucidity/shared';
import { hit } from './documents.js';

/** Newest order sorts this many of the most relevant matches by date, so weak matches can't crowd them out. */
const NEWEST_CANDIDATES = 100;

/** Builds the FTS5 expression. Quoted phrases and identifiers that mix letters and digits (a commit
 * such as b932f16) are required; other words are optional and rank matches. Single characters are
 * too common to rank anything and are dropped. */
export function recallMatch(text: string): string | undefined {
  const phrases: string[] = [];
  const rest = text.replace(/"([^"]+)"/g, (_, inner: string) => { phrases.push(inner); return ' '; });
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const terms = recallTerms(rest);
  const identifier = (term: string) => term.length >= 4 && /\p{N}/u.test(term) && /\p{L}/u.test(term);
  const required = [
    ...phrases.map(phrase => (phrase.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).join(' ')).filter(Boolean),
    ...terms.filter(identifier),
  ].map(quote);
  const optional = terms.filter(term => !identifier(term) && term.length > 1).map(quote);
  if (!required.length) return optional.length ? optional.join(' OR ') : undefined;
  return required.join(' AND ') + (optional.length ? ` AND (${[...optional, ...required].join(' OR ')})` : '');
}

/** Derived index in the runtime database. Source writes and invalidation share a transaction. */
export class RecallIndex {
  constructor(private db: any) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recall_generation (id INTEGER PRIMARY KEY CHECK(id=1), source INTEGER NOT NULL, indexed INTEGER NOT NULL, scope TEXT);
      INSERT OR IGNORE INTO recall_generation VALUES (1,0,-1,NULL);
      CREATE TABLE IF NOT EXISTS recall_documents (id TEXT PRIMARY KEY, revision TEXT NOT NULL, repo TEXT, project TEXT, conversation TEXT, document TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS recall_fts USING fts5(id UNINDEXED, text, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS recall_index_version (version INTEGER NOT NULL);
    `);
    if (db.prepare('SELECT version FROM recall_index_version').get()?.version !== 4) {
      db.exec(`BEGIN IMMEDIATE;
        DELETE FROM recall_documents; DELETE FROM recall_fts;
        DELETE FROM recall_index_version; INSERT INTO recall_index_version VALUES (4);
        UPDATE recall_generation SET indexed=-1; COMMIT;`);
    }
    for (const table of ['runs', 'records']) for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = op === 'DELETE' ? 'old' : 'new';
      // No ephemeral stream deltas: terminal completion, history imports, summaries, corrections and deletion matter.
      const condition = table === 'records' ? `${row}.bucket NOT LIKE 'recall-%'` : `${row}.terminal IS NOT NULL`;
      db.exec(`CREATE TRIGGER IF NOT EXISTS recall_${table}_${op} AFTER ${op} ON ${table}
        WHEN ${condition} BEGIN UPDATE recall_generation SET source=source+1 WHERE id=1; END;`);
    }
  }
  current(scope: string): boolean {
    const row = this.db.prepare('SELECT * FROM recall_generation WHERE id=1').get();
    return row.source === row.indexed && row.scope === scope;
  }
  /** Call inside RuntimeStore.transaction; interrupted rebuilds roll back and remain dirty on restart. */
  sync(scope: string, documents: RecallDocument[]): void {
    const keep = new Set(documents.map(d => d.id));
    for (const { id } of this.db.prepare('SELECT id FROM recall_documents').all()) {
      if (keep.has(id)) continue;
      this.db.prepare('DELETE FROM recall_fts WHERE id=?').run(id);
      this.db.prepare('DELETE FROM recall_documents WHERE id=?').run(id);
    }
    for (const doc of documents) {
      const serialized = JSON.stringify(doc);
      if (this.db.prepare('SELECT document FROM recall_documents WHERE id=?').get(doc.id)?.document === serialized) continue;
      this.db.prepare('DELETE FROM recall_fts WHERE id=?').run(doc.id);
      // Repository names are scope labels, not evidence that every message answers a question about that project.
      this.db.prepare('INSERT INTO recall_fts(id,text) VALUES (?,?)').run(doc.id, doc.text);
      this.db.prepare(`INSERT INTO recall_documents VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        revision=excluded.revision,repo=excluded.repo,project=excluded.project,conversation=excluded.conversation,document=excluded.document`)
        .run(doc.id, doc.revision, doc.repoId ?? null, doc.projectId ?? null, doc.conversationId ?? null, serialized);
    }
    this.db.prepare('UPDATE recall_generation SET indexed=source, scope=? WHERE id=1').run(scope);
  }
  read(id: string): RecallDocument | undefined {
    const row = this.db.prepare('SELECT document FROM recall_documents WHERE id=?').get(id);
    return row ? JSON.parse(row.document) : undefined;
  }
  context(doc: RecallDocument) {
    if (!doc.conversationId) return [];
    const rows = this.db.prepare("SELECT id,document FROM recall_documents WHERE conversation=? AND json_extract(document,'$.kind')='message' ORDER BY rowid")
      .all(doc.conversationId) as { id: string; document: string }[];
    const selected = rows.findIndex(row => row.id === (doc.kind === 'topic' ? doc.sourceIds?.at(-1)?.id : doc.id));
    const related = [...rows.slice(Math.max(0, selected - 2), selected + 3), ...rows.slice(-4)]
      .filter((r, i, all) => r.id !== doc.id && all.findIndex(candidate => candidate.id === r.id) === i);
    return related.map(row => hit(JSON.parse(row.document) as RecallDocument));
  }
  search(query: RecallQuery): Pick<RecallResult, 'hits' | 'nextOffset'> {
    const match = recallMatch(query.query);
    if (!match) return { hits: [] };
    const filters = [match, query.repoId ?? null, query.repoId ?? null, query.projectId ?? null, query.projectId ?? null,
      query.conversationId ?? null, query.conversationId ?? null, Number(!!query.messagesOnly)];
    const matching = `SELECT d.rowid AS row, d.id AS id, d.document AS document, snippet(recall_fts,1,'','',' … ',64) AS excerpt
      FROM recall_fts JOIN recall_documents d ON d.id=recall_fts.id
      WHERE recall_fts MATCH ? AND (? IS NULL OR repo=?) AND (? IS NULL OR project=?) AND (? IS NULL OR conversation=?)
      AND (?=0 OR json_extract(d.document,'$.kind')='message')`;
    const rows = query.order === 'newest'
      ? this.db.prepare(`WITH relevant AS (${matching} ORDER BY bm25(recall_fts), d.id LIMIT ${NEWEST_CANDIDATES})
          SELECT document, excerpt FROM relevant ORDER BY
          julianday(COALESCE(json_extract(document,'$.recordedAt'),json_extract(document,'$.savedAt'))) DESC, row DESC LIMIT ? OFFSET ?`)
        .all(...filters, query.limit + 1, query.offset)
      : this.db.prepare(`${matching} ORDER BY bm25(recall_fts), d.id LIMIT ? OFFSET ?`).all(...filters, query.limit + 1, query.offset);
    return {
      hits: rows.slice(0, query.limit).map((r: { document: string; excerpt: string }) => {
        const { text: _, ...document } = JSON.parse(r.document) as RecallDocument;
        return { ...document, excerpt: r.excerpt.slice(0, 1200) };
      }),
      ...(rows.length > query.limit ? { nextOffset: query.offset + query.limit } : {}),
    };
  }
}
