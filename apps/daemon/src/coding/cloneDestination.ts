import { existsSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { ClonePlan } from '@lucidity/shared';
import { isPathInside } from './repos.js';

const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** Accept only real remote git URLs, never a local path or a flag. */
export function isAllowedGitUrl(url: string): boolean {
  if (url.startsWith('-')) return false;
  if (/^(https?|ssh|git):\/\//.test(url)) return true;
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:/.test(url)) return true; // scp-style git@host:path
  return false;
}

/** A git URL, or `owner/name` for GitHub, as the URL to clone plus its owner and repository name. */
export function parseCloneSource(source: string): { url: string; owner?: string; name: string } | undefined {
  const raw = source.trim();
  const short = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(raw);
  const dots = (part: string) => /^\.+$/.test(part);
  if (short && !raw.startsWith('-')) return dots(short[1]!) || dots(short[2]!) ? undefined
    : { url: `https://github.com/${short[1]}/${short[2]}.git`, owner: short[1], name: short[2]! };
  if (!isAllowedGitUrl(raw)) return undefined;
  const path = raw.replace(/^[a-z]+:\/\/[^/]+\/?/i, '').replace(/^[^@/]+@[^:]+:/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const parts = path.split('/').filter(Boolean);
  const name = parts.at(-1)?.replace(/[^A-Za-z0-9._-]/g, '-');
  const owner = parts.length > 1 ? parts.at(-2) : undefined;
  if (!name || name === '.' || name === '..') return undefined;
  return { url: raw, name, ...(owner && SEGMENT.test(owner) && owner !== '.' && owner !== '..' ? { owner } : {}) };
}

/** The id discovery gives a repository at `path` inside `root`. */
export function repoIdFor(root: string, path: string): string {
  return `${basename(root)}/${relative(root, path).split(/[\\/]/).join('/')}`;
}

const isDirectory = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/**
 * Where a clone goes, from the person's own repository folders. A folder named after the owner
 * takes it; then a folder holding an `<owner>` folder takes `<owner>/<name>` inside it; otherwise
 * the chosen folder (or `fallback`) takes `<name>`. With no match and no choice, the plan lists
 * the folders to choose from.
 */
export function planClone(source: string, roots: string[], chosen?: string, fallback?: string): ClonePlan {
  const parsed = parseCloneSource(source);
  if (!parsed) throw new Error('Use a git URL (https:// or git@host:path) or owner/name for GitHub.');
  const available = roots.filter(isDirectory);
  if (!available.length) throw new Error('Add a repository folder on this computer before cloning.');
  const base = { url: parsed.url, name: parsed.name, ...(parsed.owner ? { owner: parsed.owner } : {}), roots: available };
  const owner = parsed.owner?.toLowerCase();
  let root: string | undefined, destination: string | undefined;
  if (chosen) {
    if (!available.includes(chosen)) throw new Error('Choose one of this computer’s repository folders.');
    root = chosen;
  } else if (owner) {
    root = available.find(r => basename(r).toLowerCase() === owner);
    if (!root) {
      const parent = available.find(r => isDirectory(join(r, parsed.owner!)));
      if (parent) { root = parent; destination = join(parent, parsed.owner!, parsed.name); }
    }
  }
  root ??= fallback && available.includes(fallback) ? fallback : undefined;
  if (!root) return base;
  destination ??= join(root, parsed.name);
  if (!isPathInside(root, destination)) throw new Error('Refusing to clone outside the repository folder.');
  return { ...base, root, destination, repoId: repoIdFor(root, destination) };
}

/** Fail before cloning when the destination is already taken. */
export function assertCloneDestinationFree(plan: ClonePlan): asserts plan is ClonePlan & { destination: string; repoId: string } {
  if (!plan.destination || !plan.repoId) throw new Error('Choose a repository folder for this clone.');
  if (existsSync(plan.destination)) throw new Error(`${plan.destination} already exists. Open it from the repository list instead.`);
}
