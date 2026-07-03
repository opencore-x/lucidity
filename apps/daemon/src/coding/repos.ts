import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RepoEntry } from '../config.js';

export interface ResolvedRepo {
  id: string;
  /** Absolute repo root. */
  root: string;
}

/**
 * Resolve a phone-supplied `repoId` against the allowlist to an absolute root.
 * Returns null if the id isn't allowlisted or the path isn't a git repo — the
 * phone never sends a path, so this is the only way a repo becomes reachable.
 */
export function resolveRepo(repoId: string, allowlist: RepoEntry[]): ResolvedRepo | null {
  const entry = allowlist.find((r) => r.id === repoId);
  if (!entry) return null;
  const root = resolve(entry.path);
  if (!existsSync(join(root, '.git'))) return null; // must be a git repo
  return { id: entry.id, root };
}

/** True if `target` is `root` or nested inside it — rejects `..`/absolute escapes. */
export function isPathInside(root: string, target: string): boolean {
  const r = resolve(root);
  const t = resolve(target);
  return t === r || t.startsWith(r + '/');
}
