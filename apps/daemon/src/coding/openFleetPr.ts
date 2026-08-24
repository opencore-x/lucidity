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

/** Every worker commit subject carries this, so the git log reads as Lucid's work. A PR title
 *  shouldn't wear it. */
const COMMIT_SUBJECT_PREFIX = /^Lucid:\s*/;

/**
 * Per-feature delivery: build ONE worker's PR title + body.
 *
 * The title is the worker's own FIRST commit subject, which `codeCommitMessage` already built out
 * of Lucid's summary of what it did. The lane title can't do that job and shouldn't have been
 * asked to: it's `clampTitle(brief.split('\n')[0])`, so it's the opening line of whatever was
 * typed at the board, which names the request rather than the change and is usually cut off
 * mid-thought (#308). It stays as the fallback for a branch whose subjects couldn't be read.
 *
 * The first subject rather than the last, because a steered worker's later commits are
 * refinements of the piece of work the branch is about. The rest go in the body under the brief
 * that asked for them, which is the one thing the brief is genuinely good for. Pure, unit-tested.
 */
export function workerPrSummary(
  title: string,
  brief: string,
  subjects: string[] = [],
): FleetPrSummary {
  const clean = subjects.map((s) => s.replace(COMMIT_SUBJECT_PREFIX, '').trim()).filter(Boolean);
  const t = (clean[0] || title.trim() || 'Fleet worker').slice(0, 120);
  const b = brief.trim() || t;
  // A single commit says nothing the title hasn't just said, so only list them once there are
  // several and the list is actually telling you something.
  const rest = clean.length > 1 ? `\n\nCommits:\n${clean.map((c) => `- ${c}`).join('\n')}` : '';
  return { title: t, body: b + rest };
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
