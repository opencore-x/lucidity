import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DaemonConfig, RepoEntry } from '../config.js';

/** Dirs we never descend into or treat as repos. */
const SKIP = new Set(['node_modules', '.git', 'Library', '.Trash']);

function isGitRepo(dir: string): boolean {
  return existsSync(join(dir, '.git'));
}

function childDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name))
      .map((e) => e.name);
  } catch {
    return []; // unreadable/missing dir — skip it
  }
}

/**
 * Discover git repos under each trusted root (#78). Scans depth 1, and for a
 * non-repo child, one level deeper (depth 2) — so a root can be either an org
 * folder (`~/Projects/opencore` → repos at depth 1) or a workspace parent
 * (`~/Projects` → repos at depth 2). Ids are `<rootBasename>/<relPath>`, which is
 * stable and unique across roots — and stable ids matter: a coding session keys
 * its branch + worktree + Claude Code history off the id (see runCodeTurn).
 */
export function discoverRepos(roots: string[]): RepoEntry[] {
  const out: RepoEntry[] = [];
  const seen = new Set<string>();
  const push = (id: string, path: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, path });
  };

  for (const root of roots) {
    if (!existsSync(root)) continue;
    const prefix = basename(root);
    for (const name of childDirs(root)) {
      const p1 = join(root, name);
      if (isGitRepo(p1)) {
        push(`${prefix}/${name}`, p1);
        continue;
      }
      for (const sub of childDirs(p1)) {
        const p2 = join(p1, sub);
        if (isGitRepo(p2)) push(`${prefix}/${name}/${sub}`, p2);
      }
    }
  }
  return out;
}

/**
 * The live repo allowlist: explicit `config.repos` entries merged over
 * freshly-discovered repos under `config.repoRoots`. Explicit entries win on an id
 * clash. Called per request so a repo cloned into a root shows up with no restart.
 */
export function listAllowlist(config: Pick<DaemonConfig, 'repos' | 'repoRoots'>): RepoEntry[] {
  const byId = new Map<string, RepoEntry>();
  for (const r of discoverRepos(config.repoRoots)) byId.set(r.id, r);
  for (const r of config.repos) byId.set(r.id, r); // explicit overrides discovery
  return [...byId.values()];
}
