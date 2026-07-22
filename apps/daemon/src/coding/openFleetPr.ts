import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** The daemon runs under launchd, whose PATH excludes Homebrew — so `gh` (from /opt/homebrew/bin
 *  or /usr/local/bin) may not resolve. Prepend the usual bins. (mirrors listPrs.ts) */
const GH_PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');

export interface FleetPrSummary {
  title: string;
  body: string;
}

/**
 * Build the PR's title + body from the fleet goal and the workers that actually landed. Pure so
 * it can be unit-tested; the spawn wrapper below is covered by a real run.
 */
export function fleetPrSummary(goal: string, mergedTitles: string[]): FleetPrSummary {
  const g = goal.trim() || 'Fleet';
  const title = `Fleet: ${g}`.slice(0, 120);
  const lines = mergedTitles.length
    ? mergedTitles.map((t) => `- ${t}`).join('\n')
    : '- (no worker changes)';
  const body = `${g}\n\nMerged by the fleet:\n${lines}`;
  return { title, body };
}

/**
 * Per-feature delivery: build ONE worker's PR title + body from its own title and brief. The
 * worker title already reads as a feature ("Add CSV export"), so it's the PR title; the brief is
 * the body. Pure, unit-tested.
 */
export function workerPrSummary(title: string, brief: string): FleetPrSummary {
  const t = (title.trim() || 'Fleet worker').slice(0, 120);
  return { title: t, body: brief.trim() || t };
}

export interface FleetPrResult {
  url?: string;
  error?: string;
}

function ghError(err: unknown): string {
  const stderr = (err as { stderr?: unknown })?.stderr;
  const raw =
    typeof stderr === 'string' && stderr.trim()
      ? stderr
      : err instanceof Error
        ? err.message
        : String(err);
  return (raw.split('\n')[0] ?? '').slice(0, 200);
}

/**
 * Push the integration branch and open (or reuse) ONE pull request for the whole fan-out.
 *
 * Runs from the lucid/<repo> worktree, which is on the integration branch and shares the repo's
 * GitHub remote. The branch is force-pushed because each fleet resets it fresh to HEAD before
 * merging — its history is authored per-run, so the remote must follow. If a PR for the branch is
 * already open (a re-integrated fleet), its URL is returned and the force-push updates it in place
 * rather than opening a duplicate.
 *
 * Never throws: a missing/unauthed `gh`, or a repo with no GitHub remote, returns `{ error }` the
 * phone can surface — the fleet already merged locally regardless.
 */
export async function openFleetPr(
  worktreePath: string,
  branch: string,
  summary: FleetPrSummary,
  base?: string,
): Promise<FleetPrResult> {
  const env = { ...process.env, PATH: GH_PATH };
  const run = (cmd: string, args: string[]) =>
    exec(cmd, args, { cwd: worktreePath, env, maxBuffer: 8 * 1024 * 1024 });

  try {
    await run('git', ['push', '--force', '-u', 'origin', branch]);
  } catch (err) {
    return { error: ghError(err) };
  }

  // Reuse an existing open PR for this branch rather than opening a duplicate — the force-push
  // above already updated its head.
  try {
    const { stdout } = await run('gh', [
      'pr',
      'list',
      '--head',
      branch,
      '--state',
      'open',
      '--json',
      'url',
      '--limit',
      '1',
    ]);
    const existing = JSON.parse(stdout) as { url: string }[];
    if (existing[0]?.url) return { url: existing[0].url };
  } catch {
    // A listing failure shouldn't block a first PR — fall through to create.
  }

  try {
    const { stdout } = await run('gh', [
      'pr',
      'create',
      '--head',
      branch,
      // Target the branch the fleet forked from (repo HEAD), NOT gh's default of the remote's
      // default branch — those differ (e.g. a repo checked out on `develop` whose default is
      // `main`), and defaulting would open a noisy PR full of unrelated commits.
      ...(base ? ['--base', base] : []),
      '--title',
      summary.title,
      '--body',
      summary.body,
    ]);
    const url = stdout
      .trim()
      .split('\n')
      .find((l) => l.startsWith('http'));
    return url ? { url } : { error: 'PR created but no URL returned' };
  } catch (err) {
    return { error: ghError(err) };
  }
}
