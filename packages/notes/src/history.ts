import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { noteRevision } from './revision.js';

export type NoteOperation = 'append' | 'overwrite' | 'edit' | 'undo';

export interface StoredChange {
  id: string;
  path: string;
  at: string;
  operation: NoteOperation;
  before: string;
  after: string;
}

const KEPT_PER_NOTE = 20;
const CHANGE_ID = /^\d{6}-[a-f0-9]{8}$/;
const LOCK_WAIT_MS = 2_000;
const SQLITE_BUSY = 5;

/** Spellings a case or normalization insensitive disk treats as one name. */
const fold = (path: string) =>
  path.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');

/**
 * One folder per vault and note, outside the vault so nothing extra syncs. The
 * folded name also finds the history of a note that has since been deleted.
 */
export function historyFolder(
  historyDir: string,
  root: string,
  path: string,
): string {
  // The native call returns the vault's spelling on disk, not the caller's.
  const vault = existsSync(root) ? realpathSync.native(root) : root;
  return join(historyDir, noteRevision(vault), noteRevision(fold(path)));
}

/** On a case sensitive disk two notes can fold to one name; keep them apart. */
export function isSameNote(
  root: string,
  recorded: string,
  asked: string,
): boolean {
  const onDisk = (path: string) =>
    existsSync(join(root, path)) ? realpathSync.native(join(root, path)) : null;
  return recorded === asked || onDisk(recorded) === onDisk(asked);
}

/**
 * One lock for every tool write, since the writers are separate processes. Not one
 * per note: a case or normalization insensitive disk gives a note many spellings.
 *
 * The OS releases a SQLite lock when its holder exits, including a crash, so
 * there is no stale lock to take over. Never delete the database.
 */
export function withWriteLock<T>(historyDir: string, run: () => T): T {
  const db = openLock(historyDir);
  try {
    return run();
  } finally {
    db.close();
  }
}

function openLock(historyDir: string): { close(): void } {
  let db;
  try {
    mkdirSync(historyDir, { recursive: true, mode: 0o700 });
    // Loaded here so reading notes never depends on it. Needs Node 22.13.
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    db = new DatabaseSync(join(historyDir, 'write-lock.sqlite'));
    db.exec(`PRAGMA busy_timeout=${LOCK_WAIT_MS}; BEGIN EXCLUSIVE;`);
    return db;
  } catch (error) {
    db?.close();
    if ((error as { errcode?: number }).errcode === SQLITE_BUSY)
      throw new Error('another change to this note is in progress; try again');
    throw new Error(
      `could not save a previous version, so the note was not changed: ${(error as Error).message}`,
    );
  }
}

/** Oldest first. */
export function changeIds(folder: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .filter((id) => CHANGE_ID.test(id))
    .sort();
}

export function loadChange(folder: string, id: string): StoredChange {
  if (!CHANGE_ID.test(id) || !changeIds(folder).includes(id))
    throw new Error(`no saved change "${id}" for this note`);
  return JSON.parse(readFileSync(join(folder, `${id}.json`), 'utf8'));
}

/** Call while holding the write lock. */
export function saveChange(
  folder: string,
  change: Omit<StoredChange, 'id' | 'at'>,
): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const ids = changeIds(folder);
  const next = Number(ids.at(-1)?.slice(0, 6) ?? 0) + 1;
  const id = `${String(next).padStart(6, '0')}-${randomUUID().slice(0, 8)}`;
  const target = join(folder, `${id}.json`);
  const temporary = `${target}.tmp`;
  writeFileSync(
    temporary,
    JSON.stringify({ ...change, id, at: new Date().toISOString() }),
    { mode: 0o600 },
  );
  renameSync(temporary, target);
  return id;
}

export function dropChange(folder: string, id: string): void {
  rmSync(join(folder, `${id}.json`), { force: true });
}

/** Only after the write landed, so a refused one never costs an old version. */
export function pruneChanges(folder: string): void {
  for (const id of changeIds(folder).slice(0, -KEPT_PER_NOTE))
    dropChange(folder, id);
}
