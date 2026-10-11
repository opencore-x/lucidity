/** What a coding reply changed, kept in place of the diff itself. */
export interface DiffChanges {
  added: number;
  removed: number;
  /** Paths the diff touched, capped so a sweeping change can't bloat the chat. */
  files: string[];
}

const MAX_FILES = 40;

/** Count a unified diff the way `git diff --stat` does: the `+++` and `---` file headers are
 *  markers, not content. One pass, because old diffs run to megabytes. */
export function changesOf(diff: string): DiffChanges {
  let added = 0;
  let removed = 0;
  const files: string[] = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('+')) {
      if (!line.startsWith('+++')) added += 1;
    } else if (line.startsWith('-')) {
      if (!line.startsWith('---')) removed += 1;
    } else if (line.startsWith('diff --git ')) {
      const file = / b\/(\S+)$/.exec(line)?.[1];
      if (file && files.length < MAX_FILES && !files.includes(file)) files.push(file);
    }
  }
  return { added, removed, files };
}

/**
 * A diff is unreadable on a phone and was most of the chat's weight: one reply carried 5.5 MB,
 * all of it held in memory and rewritten to disk whenever the chat was saved. The phone keeps the
 * counts and the file names instead. `diff` stays as an empty string because "this was a coding
 * turn" is read from its presence.
 */
export function compactDiff<T extends { diff?: string; changes?: DiffChanges }>(message: T): T {
  if (!message.diff) return message;
  const changes = message.diff.trim() ? changesOf(message.diff) : message.changes;
  return { ...message, diff: '', ...(changes ? { changes } : {}) };
}

export const compactDiffs = <T extends { diff?: string; changes?: DiffChanges }>(messages: T[]): T[] =>
  messages.some((message) => message.diff) ? messages.map(compactDiff) : messages;
