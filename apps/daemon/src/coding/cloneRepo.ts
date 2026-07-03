import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isPathInside } from './repos.js';

export interface CloneRequest {
  id: string;
  url: string;
}

export interface CloneRepoDeps {
  /** Where clones land. Absent → phone cloning is disabled. */
  workspaceRoot?: string;
  /** Serialize + send one wire message to the phone. */
  send: (obj: unknown) => void;
  signal?: AbortSignal;
}

/** Accept only real remote git URLs — never a local path (the phone must not be
 *  able to make the daemon touch an arbitrary local dir) and never a flag. */
export function isAllowedGitUrl(url: string): boolean {
  if (url.startsWith('-')) return false;
  if (/^(https?|ssh|git):\/\//.test(url)) return true;
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:/.test(url)) return true; // scp-style git@host:path
  return false;
}

/** Derive a filesystem-safe repo dir name from a git URL. */
export function repoNameFromUrl(url: string): string {
  const tail = url.replace(/\.git$/, '').replace(/[/:]+$/, '');
  const seg = tail.split(/[/:]/).pop() ?? '';
  return seg.replace(/[^A-Za-z0-9._-]/g, '-');
}

/**
 * Clone a repo the phone asked for (#78). The phone sends a git URL, never a path;
 * we clone into the configured `workspaceRoot` using the Mac's own git/ssh creds,
 * validate the destination stays inside that root, and stream clone progress. On
 * success we emit `clone_result` with the new `<root>/<name>` id so the phone can
 * refresh the picker and open it.
 */
export async function cloneRepo(req: CloneRequest, deps: CloneRepoDeps): Promise<void> {
  const { workspaceRoot, send, signal } = deps;
  const fail = (message: string) => send({ type: 'error', requestId: req.id, message });

  if (!workspaceRoot) {
    return fail('Cloning is off: set "workspaceRoot" (or a repoRoot) in the daemon config.');
  }
  const url = req.url.trim();
  if (!isAllowedGitUrl(url)) return fail('That doesn’t look like a git URL (use https:// or git@host:path).');

  const name = repoNameFromUrl(url);
  if (!name) return fail('Could not derive a repo name from that URL.');

  const dest = join(workspaceRoot, name);
  if (!isPathInside(workspaceRoot, dest)) return fail('Refusing to clone outside the workspace root.');
  if (existsSync(dest)) return fail(`"${name}" already exists in the workspace — pick it from the list, or rename it.`);

  send({ type: 'delta', requestId: req.id, text: `Cloning ${name}…\n` });

  const code = await new Promise<number>((resolve) => {
    // `--` guards against a URL that starts with a dash slipping through as a flag.
    const child = spawn('git', ['clone', '--progress', '--', url, dest], { signal });
    child.stderr?.on('data', (c: Buffer) => send({ type: 'delta', requestId: req.id, text: c.toString() }));
    child.on('error', () => resolve(-1));
    child.on('close', (c) => resolve(c ?? -1));
  });

  if (code !== 0) return fail(`Clone failed (git exited ${code}). Check the URL and your access.`);

  const repoId = `${basename(workspaceRoot)}/${name}`;
  send({ type: 'clone_result', requestId: req.id, repoId });
  send({ type: 'done', requestId: req.id, text: `Cloned ${repoId}.` });
}
