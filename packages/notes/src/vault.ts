import {
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  statSync,
  rmSync,
  linkSync,
  type Dirent,
} from 'node:fs';
import {
  resolve,
  join,
  dirname,
  basename,
  relative,
  sep,
  isAbsolute,
} from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  parseFrontmatter,
  noteTitle,
  isJournalRecordPath,
} from '@lucidity/shared';
import {
  changeIds,
  dropChange,
  historyFolder,
  isSameNote,
  loadChange,
  pruneChanges,
  saveChange,
  withWriteLock,
  type NoteOperation,
  type StoredChange,
} from './history.js';
import { revertChange } from './revert.js';
import { noteRevision } from './revision.js';

export type WriteMode = 'create' | 'append' | 'overwrite';

export interface NoteSummary {
  /** Path relative to the vault root, posix-style. */
  path: string;
  title: string;
  /** ISO 8601 last-modified time. */
  mtime: string;
}

export interface NoteContent extends NoteSummary {
  frontmatter: Record<string, unknown>;
  body: string;
  /** Raw file contents (frontmatter + body). */
  content: string;
  revision: string;
}

export interface WriteOptions {
  /** Revision of the read this change is based on. Any other current content rejects it. */
  expectedRevision?: string;
  /** Folder outside the vault that keeps previous versions for undo. */
  historyDir?: string;
}

export interface NoteWrite extends NoteSummary {
  revision: string;
  /** Present when the previous version was saved. */
  changeId?: string;
}

export interface NoteChange {
  id: string;
  /** ISO 8601 time of the change. */
  at: string;
  operation: NoteOperation;
  previousRevision: string;
  revision: string;
}

export interface SearchHit {
  path: string;
  /** 1-based line number; 0 means the match was on the filename only. */
  line: number;
  snippet: string;
}

/**
 * Resolves a caller-supplied relative path to an absolute path *inside* the
 * vault, or throws. This is the security boundary for every read/write: it
 * rejects absolute paths, `..` traversal, and non-`.md` files. `resolve`
 * normalises `..` segments before the containment check, so `a/../../x.md`
 * is caught.
 */
export function resolveInVault(root: string, rel: string): string {
  if (typeof rel !== 'string' || rel.trim() === '') {
    throw new Error('note path is required');
  }
  if (isAbsolute(rel)) {
    throw new Error('note path must be relative to the vault');
  }
  const rootResolved = resolve(root);
  const target = resolve(rootResolved, rel);
  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
    throw new Error('note path escapes the vault');
  }
  if (!target.toLowerCase().endsWith('.md')) {
    throw new Error('only .md files are allowed');
  }
  if (isJournalRecordPath(relative(rootResolved, target)))
    throw new Error('Use Journal to read or change its managed records.');
  return target;
}

/** List notes (most-recently-modified first). Hidden dirs (.obsidian, .git, .trash) are skipped. */
export function listNotes(
  root: string,
  opts: { folder?: string; limit?: number } = {},
): NoteSummary[] {
  const limit = opts.limit ?? 50;
  const rootResolved = resolve(root);
  const base = opts.folder
    ? resolveDirInVault(rootResolved, opts.folder)
    : rootResolved;

  const files: string[] = [];
  walk(base, files);

  return files
    .filter((f) => !isJournalRecordPath(toRel(rootResolved, f)))
    .map((f) => ({ f, mtime: safeMtimeMs(f) }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
    .map(({ f, mtime }) => ({
      path: toRel(rootResolved, f),
      title: titleFor(f),
      mtime: new Date(mtime).toISOString(),
    }));
}

export function readNote(root: string, rel: string): NoteContent {
  const rootResolved = resolve(root);
  const target = resolveInVault(rootResolved, rel);
  const content = readFileSync(target, 'utf8');
  const { data, body } = parseFrontmatter(content);
  return {
    path: toRel(rootResolved, target),
    title: noteTitle(content, basename(target)),
    frontmatter: data,
    body,
    content,
    revision: noteRevision(content),
    mtime: new Date(safeMtimeMs(target)).toISOString(),
  };
}

/**
 * Write a note. `create` (default) refuses to clobber an existing note;
 * `append` adds to the end (creating the file if absent); `overwrite` replaces
 * it. All modes write atomically (temp file + rename) so a crash mid-write can
 * never leave a half-written note.
 */
export function writeNote(
  root: string,
  rel: string,
  content: string,
  mode: WriteMode = 'create',
  options: WriteOptions = {},
): NoteWrite {
  const rootResolved = resolve(root);
  const target = resolveInVault(rootResolved, rel);
  const operation = mode === 'append' ? 'append' : 'overwrite';

  return changeNote(rootResolved, target, operation, options, (prev) => {
    if (prev === null) return content;
    if (mode === 'create') {
      throw new Error(
        `note already exists: ${toRel(rootResolved, target)} (use mode "append" or "overwrite")`,
      );
    }
    if (mode === 'overwrite') return content;
    return prev === '' || prev.endsWith('\n')
      ? prev + content
      : `${prev}\n${content}`;
  });
}

/**
 * Surgically replace an exact span inside an existing note, leaving the rest of
 * the file byte-for-byte intact — the safe alternative to an `overwrite` for
 * mid-file edits (no whole-file reflow, no dropped content, no mangled
 * frontmatter). Mirrors Claude Code's `Edit`: `oldString` must be present, and
 * unique unless `replaceAll`. Writes atomically (temp + rename), same as
 * {@link writeNote}.
 */
export function editNote(
  root: string,
  rel: string,
  oldString: string,
  newString: string,
  replaceAll = false,
  options: WriteOptions = {},
): NoteWrite {
  const rootResolved = resolve(root);
  const target = resolveInVault(rootResolved, rel);

  if (typeof oldString !== 'string' || oldString === '') {
    throw new Error('oldString is required');
  }
  if (oldString === newString) {
    throw new Error('oldString and newString are identical');
  }

  return changeNote(rootResolved, target, 'edit', options, (prev) => {
    if (prev === null) {
      throw new Error(`note not found: ${toRel(rootResolved, target)}`);
    }
    const count = countOccurrences(prev, oldString);
    if (count === 0) {
      throw new Error(`oldString not found in ${toRel(rootResolved, target)}`);
    }
    if (count > 1 && !replaceAll) {
      throw new Error(
        `oldString is not unique in ${toRel(rootResolved, target)} (${count} matches). ` +
          'Add surrounding context to make it unique, or pass replaceAll',
      );
    }

    // Index-based splice (not String.replace) so `$`-sequences in newString are
    // inserted literally and the untouched bytes stay exactly as they were.
    if (replaceAll) return prev.split(oldString).join(newString);
    const idx = prev.indexOf(oldString);
    return prev.slice(0, idx) + newString + prev.slice(idx + oldString.length);
  });
}

/** Saved previous versions of a note, newest first. */
export function listNoteChanges(
  root: string,
  rel: string,
  historyDir: string,
): NoteChange[] {
  const rootResolved = resolve(root);
  const path = toRel(rootResolved, resolveInVault(rootResolved, rel));
  const folder = historyFolder(historyDir, rootResolved, path);
  return changeIds(folder)
    .reverse()
    .map((id) => loadChange(folder, id))
    .filter((change) => isSameNote(rootResolved, change.path, path))
    .map((change) => ({
      id: change.id,
      at: change.at,
      operation: change.operation,
      previousRevision: noteRevision(change.before),
      revision: noteRevision(change.after),
    }));
}

/** The note as it was before one saved change. */
export function readNoteChange(
  root: string,
  rel: string,
  historyDir: string,
  id: string,
): NoteChange & { previousContent: string } {
  const rootResolved = resolve(root);
  const path = toRel(rootResolved, resolveInVault(rootResolved, rel));
  const change = savedChange(historyDir, rootResolved, path, id);
  return {
    id,
    at: change.at,
    operation: change.operation,
    previousRevision: noteRevision(change.before),
    revision: noteRevision(change.after),
    previousContent: change.before,
  };
}

/**
 * Reverse one saved change and keep every edit made since. Refuses, leaving the
 * note alone, when a later edit touches the same lines. An undo is itself saved
 * and can be undone.
 */
export function undoNoteChange(
  root: string,
  rel: string,
  id: string,
  options: WriteOptions & { historyDir: string },
): NoteWrite {
  const rootResolved = resolve(root);
  const target = resolveInVault(rootResolved, rel);
  const path = toRel(rootResolved, target);
  const change = savedChange(options.historyDir, rootResolved, path, id);

  return changeNote(rootResolved, target, 'undo', options, (current) => {
    if (current === null) {
      throw new Error(
        `note not found: ${path}. Read its previous version from the note history instead.`,
      );
    }
    const next = revertChange(change.before, change.after, current);
    if (next === null) {
      throw new Error(
        `later edits in ${path} touch the same lines, so change ${id} was not undone. ` +
          'Read its previous version from the note history and apply what you need as an edit.',
      );
    }
    return next;
  });
}

/** Naive case-insensitive substring search over filenames + bodies. No index. */
export function searchNotes(
  root: string,
  query: string,
  opts: { limit?: number } = {},
): SearchHit[] {
  const limit = opts.limit ?? 20;
  const q = query.toLowerCase();
  if (q.trim() === '') return [];

  const rootResolved = resolve(root);
  const files: string[] = [];
  walk(rootResolved, files);
  files.sort((a, b) => safeMtimeMs(b) - safeMtimeMs(a));

  const hits: SearchHit[] = [];
  for (const f of files) {
    if (hits.length >= limit) break;
    const rel = toRel(rootResolved, f);
    if (isJournalRecordPath(rel)) continue;
    let raw: string;
    try {
      raw = readFileSync(f, 'utf8');
    } catch {
      continue;
    }

    const lines = raw.split(/\r?\n/);
    let matchedBody = false;
    for (let i = 0; i < lines.length; i++) {
      if (hits.length >= limit) break;
      const line = lines[i];
      if (line === undefined) continue;
      if (line.toLowerCase().includes(q)) {
        hits.push({
          path: rel,
          line: i + 1,
          snippet: line.trim().slice(0, 200),
        });
        matchedBody = true;
      }
    }
    if (!matchedBody && rel.toLowerCase().includes(q) && hits.length < limit) {
      hits.push({ path: rel, line: 0, snippet: titleFor(f) });
    }
  }
  return hits;
}

/**
 * A small, bounded digest of the most-recent notes (title + path), for weaving
 * into daemon briefing/chat prompts. Bounded by `limit` (count) and `maxBytes`
 * so it can never blow up the prompt.
 */
export function readNotesContext(
  root: string,
  opts: { limit?: number; maxBytes?: number } = {},
): string {
  const limit = opts.limit ?? 15;
  const maxBytes = opts.maxBytes ?? 2048;

  const lines: string[] = [];
  let bytes = 0;
  for (const n of listNotes(root, { limit })) {
    if (/^MEMORY(?:\.export)?\.md$/i.test(n.path)) continue;
    const line = `- ${n.title} (${n.path})`;
    bytes += Buffer.byteLength(line, 'utf8') + 1;
    if (bytes > maxBytes) break;
    lines.push(line);
  }
  return lines.join('\n');
}

// ----- internals -----

function savedChange(
  historyDir: string,
  rootResolved: string,
  path: string,
  id: string,
): StoredChange {
  const folder = historyFolder(historyDir, rootResolved, path);
  const change = loadChange(folder, id);
  if (!isSameNote(rootResolved, change.path, path))
    throw new Error(`no saved change "${id}" for this note`);
  return change;
}

function resolveDirInVault(rootResolved: string, rel: string): string {
  if (isAbsolute(rel)) throw new Error('folder must be relative to the vault');
  const target = resolve(rootResolved, rel);
  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
    throw new Error('folder escapes the vault');
  }
  return target;
}

function walk(dir: string, acc: string[]): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue; // skip .obsidian, .git, .trash, dot-temp
    if (e.isSymbolicLink()) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) acc.push(full);
  }
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    count++;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return count;
}

/** Every mutation goes through here: revision check, saved previous version, atomic write. */
function changeNote(
  rootResolved: string,
  target: string,
  operation: NoteOperation,
  { expectedRevision, historyDir }: WriteOptions,
  next: (previous: string | null) => string,
): NoteWrite {
  const path = toRel(rootResolved, target);
  const folder = historyDir
    ? historyFolder(historyDir, rootResolved, path)
    : undefined;

  const changed = () =>
    new Error(
      `note changed while writing: ${path}. Nothing was written. Read it again.`,
    );

  const apply = (unlocked?: unknown): NoteWrite => {
    const previous = readExisting(target);
    // Only a new note, with no version to keep, is written without the lock.
    if (unlocked && previous !== null) throw unlocked;
    if (expectedRevision !== undefined) {
      if (previous === null)
        throw new Error(
          `note changed: ${path} no longer exists (it may have been moved or deleted). Nothing was written.`,
        );
      if (noteRevision(previous) !== expectedRevision)
        throw new Error(
          `note changed since that revision: ${path}. Nothing was written. Read it again and reapply the change to the current content.`,
        );
    }
    const content = next(previous);
    let changeId: string | undefined;
    if (content !== previous) {
      try {
        atomicWrite(target, content, (temporary) => {
          if (folder && previous !== null)
            changeId = saveChange(folder, {
              path,
              operation,
              before: previous,
              after: content,
            });
          // Editors and sync do not take our lock, so this look stays last,
          // right before the file is replaced.
          if (readExisting(target) !== previous) throw changed();
          if (previous !== null) return renameSync(temporary, target);
          try {
            // Unlike a rename, a link cannot replace a note that just appeared.
            linkSync(temporary, target);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST')
              throw changed();
            renameSync(temporary, target); // A disk without hard links.
          }
        });
      } catch (error) {
        if (folder && changeId) dropChange(folder, changeId);
        throw error;
      }
      if (folder && changeId) pruneChanges(folder);
    }
    return {
      path,
      title: noteTitle(content, basename(target)),
      mtime: new Date(safeMtimeMs(target)).toISOString(),
      revision: noteRevision(content),
      ...(changeId ? { changeId } : {}),
    };
  };

  if (!historyDir) return apply();
  let locked = false;
  try {
    return withWriteLock(historyDir, () => {
      locked = true;
      return apply();
    });
  } catch (error) {
    if (locked) throw error;
    return apply(error);
  }
}

function readExisting(target: string): string | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const text = bytes.toString('utf8');
  // Rewriting would corrupt the other bytes, and the saved version could not restore them.
  if (!Buffer.from(text, 'utf8').equals(bytes))
    throw new Error('note is not valid UTF-8 text, so it was left unchanged');
  return text;
}

function atomicWrite(
  target: string,
  data: string,
  publish: (temporary: string) => void,
): void {
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(target)}.${randomUUID()}.tmp`);
  writeFileSync(tmp, data, 'utf8');
  try {
    publish(tmp);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function toRel(rootResolved: string, full: string): string {
  return relative(rootResolved, full).split(sep).join('/');
}

function safeMtimeMs(f: string): number {
  try {
    return statSync(f).mtimeMs;
  } catch {
    return 0;
  }
}

function titleFor(f: string): string {
  try {
    return noteTitle(readFileSync(f, 'utf8'), basename(f));
  } catch {
    return basename(f).replace(/\.md$/i, '');
  }
}
