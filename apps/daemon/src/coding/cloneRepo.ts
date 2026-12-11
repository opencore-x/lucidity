import { spawn } from 'node:child_process';
import type { ClonePlan } from '@lucidity/shared';
import { assertCloneDestinationFree, isAllowedGitUrl, planClone } from './cloneDestination.js';
import { prepareLucidityFolder } from './lucidityFolder.js';

export { isAllowedGitUrl } from './cloneDestination.js';

export interface CloneRequest {
  id: string;
  url: string;
}

export interface CloneRepoDeps {
  /** Where clones land when no repository folder matches the owner. Absent → phone cloning is disabled. */
  workspaceRoot?: string;
  /** The computer's repository folders; a folder named after the owner takes the clone. */
  roots?: string[];
  /** Serialize + send one wire message to the phone. */
  send: (obj: unknown) => void;
  signal?: AbortSignal;
  /** Whether a finished clone gets its `.lucidity` folder. Absent: yes. */
  lucidityFolder?: boolean;
}

/** Derive a filesystem-safe repo dir name from a git URL. */
export function repoNameFromUrl(url: string): string {
  const tail = url.replace(/\.git$/, '').replace(/[/:]+$/, '');
  const seg = tail.split(/[/:]/).pop() ?? '';
  return seg.replace(/[^A-Za-z0-9._-]/g, '-');
}

function gitClone(url: string, dest: string, signal?: AbortSignal, progress?: (text: string) => void): Promise<number> {
  return new Promise<number>((resolve) => {
    // `--` guards against a URL that starts with a dash slipping through as a flag.
    const child = spawn('git', ['clone', '--progress', '--', url, dest], { signal });
    child.stderr?.on('data', (c: Buffer) => progress?.(c.toString()));
    child.on('error', () => resolve(-1));
    child.on('close', (c) => resolve(c ?? -1));
  });
}

/**
 * Clone a repo the phone asked for (#78). The phone sends a git URL, never a path; we clone into
 * the repository folder that matches its owner, or the configured `workspaceRoot`, using the Mac's
 * own git/ssh creds, and stream clone progress. On success we emit `clone_result` with the new id
 * so the phone can refresh the picker and open it.
 */
export async function cloneRepo(req: CloneRequest, deps: CloneRepoDeps): Promise<void> {
  const { workspaceRoot, send, signal } = deps;
  const fail = (message: string) => send({ type: 'error', requestId: req.id, message });

  if (!workspaceRoot) {
    return fail('Cloning is off: set "workspaceRoot" (or a repoRoot) in the daemon config.');
  }
  const url = req.url.trim();
  if (!isAllowedGitUrl(url)) return fail('That doesn’t look like a git URL (use https:// or git@host:path).');

  let plan: ClonePlan;
  try {
    plan = planClone(url, [...new Set([...(deps.roots ?? []), workspaceRoot])], undefined, workspaceRoot);
    assertCloneDestinationFree(plan);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }

  send({ type: 'delta', requestId: req.id, text: `Cloning ${plan.name}…\n` });
  const code = await gitClone(url, plan.destination, signal, text => send({ type: 'delta', requestId: req.id, text }));
  if (code !== 0) return fail(`Clone failed (git exited ${code}). Check the URL and your access.`);
  await prepareLucidityFolder(plan.destination, { lucidityFolder: deps.lucidityFolder });

  send({ type: 'clone_result', requestId: req.id, repoId: plan.repoId });
  send({ type: 'done', requestId: req.id, text: `Cloned ${plan.repoId}.` });
}

/** Desktop clone: preview the destination, or clone and report it once git finishes. */
export async function cloneRepository(
  input: { source: string; root?: string; plan?: boolean },
  deps: { roots: string[]; signal?: AbortSignal; lucidityFolder?: boolean },
): Promise<{ plan: ClonePlan; cloned?: boolean }> {
  const plan = planClone(input.source, deps.roots, input.root);
  if (input.plan) return { plan };
  assertCloneDestinationFree(plan);
  const code = await gitClone(plan.url, plan.destination, deps.signal);
  if (code !== 0) throw new Error(`Clone failed (git exited ${code}). Check the address and that this computer can access the repository.`);
  await prepareLucidityFolder(plan.destination, { lucidityFolder: deps.lucidityFolder });
  return { plan, cloned: true };
}
