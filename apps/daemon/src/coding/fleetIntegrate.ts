import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ensureWorkspace, sessionBranch } from './worktree.js';

const exec = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

export interface FleetConflict {
  workerId: string;
  /** The files that couldn't merge cleanly. */
  paths: string[];
}

export interface IntegrationResult {
  /** The branch the workers were integrated onto — the bare `lucid/<repo>` session, which
   *  is also where the fleet's single PR opens from. */
  branch: string;
  /** Worker ids that merged cleanly, in the order they landed. */
  merged: string[];
  /** Workers whose branch conflicted; their merge was aborted and left for the user to hand
   *  back to the worker as a fresh turn. */
  conflicts: FleetConflict[];
}

/**
 * Integrate finished workers onto the fleet branch, one at a time in merge order.
 *
 * The integration worktree is the bare repo session (`lucid/<repo>`), reset to HEAD, so the
 * fan-out's result is a single branch cut fresh from where the user started — clean history to
 * open one PR from. Each worker's `fleet/<repo>/<workerId>` branch is merged in; a conflict is
 * caught (not thrown), the merge aborted so the next worker can still land, and reported via
 * `onConflict` so the conductor surfaces it in the feed rather than silently dropping work.
 *
 * Sequential and in order because that's where overlap actually bites: the workers ran in
 * isolated worktrees and never raced each other on disk — only the merge can conflict, and only
 * against what already landed.
 */
export async function integrateWorkers(
  repoRoot: string,
  repoId: string,
  workers: { workerId: string; mergeOrder: number }[],
  opts: {
    baseDir?: string;
    onMerged?: (workerId: string) => void;
    onConflict?: (conflict: FleetConflict) => void;
  } = {},
): Promise<IntegrationResult> {
  const branch = sessionBranch(repoId);
  // Fresh bare session = lucid/<repo> reset to HEAD: the integration target.
  const ws = await ensureWorkspace(repoRoot, repoId, {
    fresh: true,
    baseDir: opts.baseDir,
  });

  const ordered = [...workers].sort((a, b) => a.mergeOrder - b.mergeOrder);
  const merged: string[] = [];
  const conflicts: FleetConflict[] = [];

  for (const w of ordered) {
    const workerBranch = sessionBranch(repoId, w.workerId);
    try {
      await git(ws.path, [
        'merge',
        '--no-ff',
        '-m',
        `Merge fleet worker ${w.workerId}`,
        workerBranch,
      ]);
      merged.push(w.workerId);
      opts.onMerged?.(w.workerId);
    } catch {
      // A conflict (or any merge failure): record the unmerged paths, abort so the branch is
      // clean for the next worker, and report. Never fatal — one bad lane can't sink the fleet.
      const unmerged = await git(ws.path, [
        'diff',
        '--name-only',
        '--diff-filter=U',
      ]).catch(() => '');
      const paths = unmerged
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await git(ws.path, ['merge', '--abort']).catch(() => {});
      const conflict: FleetConflict = { workerId: w.workerId, paths };
      conflicts.push(conflict);
      opts.onConflict?.(conflict);
    }
  }

  return { branch, merged, conflicts };
}
