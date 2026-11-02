import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkspaceMode, PrInfo } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import { resolveRepo } from './repos.js';
import { listAllowlist } from './discover.js';
import { currentBranch, sessionBranch } from './worktree.js';

const exec = promisify(execFile);

/** The daemon runs under launchd, whose PATH is minimal and typically excludes Homebrew — so
 *  `git` (from /usr/bin) resolves but `gh` (from /opt/homebrew/bin or /usr/local/bin) may not.
 *  Prepend the usual Homebrew bins so the CLI is found whether the Mac is Apple Silicon or Intel. */
export const GH_PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');

interface GhPr {
  number: number;
  title: string;
  url: string;
  headRefName: string;
  isDraft: boolean;
}

/**
 * The open GitHub PRs for a repo, plus the branch this coding session commits onto so the phone
 * can pick out "this session's" PR (its head === that branch). Resolved via the `gh` CLI against
 * the user's existing GitHub auth on the Mac — the phone can't run gh, so the daemon answers.
 *
 * Never throws: a missing/unauthed `gh`, or a repo with no GitHub remote, returns an empty list
 * plus a short `error` the phone can surface, rather than failing the request.
 */
export async function listPrs(
  repoId: string,
  mode: WorkspaceMode | undefined,
  config: DaemonConfig,
): Promise<{ branch?: string; prs: PrInfo[]; error?: string }> {
  const repo = resolveRepo(repoId, listAllowlist(config));
  if (!repo) return { prs: [], error: 'repo not found' };

  // The branch the session's work lands on: its lucid/<repoId> worktree branch (worktree mode,
  // the default), or the live checkout branch (in-place). Best-effort — a detached HEAD or git
  // failure just omits it, so the chip match is skipped but the repo-wide list still loads.
  let branch: string | undefined;
  if (mode === 'in-place') {
    branch = await currentBranch(repo.root).then((b) => (b && b !== 'HEAD' ? b : undefined), () => undefined);
  } else {
    branch = sessionBranch(repoId);
  }

  try {
    const { stdout } = await exec(
      'gh',
      ['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'number,title,url,headRefName,isDraft'],
      { cwd: repo.root, env: { ...process.env, PATH: GH_PATH }, maxBuffer: 8 * 1024 * 1024 },
    );
    const raw = JSON.parse(stdout) as GhPr[];
    const prs: PrInfo[] = raw.map((p) => ({
      number: p.number,
      title: p.title,
      url: p.url,
      headRefName: p.headRefName,
      isDraft: p.isDraft,
    }));
    return { branch, prs };
  } catch (err) {
    // gh prints the actionable reason (not installed / not authed / no remote) on stderr.
    const stderr = (err as { stderr?: unknown })?.stderr;
    const raw = typeof stderr === 'string' && stderr.trim() ? stderr : err instanceof Error ? err.message : String(err);
    return { branch, prs: [], error: (raw.split('\n')[0] ?? '').slice(0, 200) };
  }
}

/** The head commit of the merged pull request opened from `branch`, if there is one. Never throws. */
export async function mergedPrHead(repoRoot: string, branch: string): Promise<string | undefined> {
  try {
    const { stdout } = await exec(
      'gh',
      ['pr', 'list', '--head', branch, '--state', 'merged', '--limit', '1', '--json', 'headRefOid'],
      { cwd: repoRoot, env: { ...process.env, PATH: GH_PATH }, maxBuffer: 1024 * 1024 },
    );
    return (JSON.parse(stdout) as { headRefOid?: string }[])[0]?.headRefOid;
  } catch {
    return undefined;
  }
}
