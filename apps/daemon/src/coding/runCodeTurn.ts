import type { AgentExecutor, ExecutorStreamEvent } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { ensureSessionWorktree, diffWorktree, commitWorktree, type Worktree } from './worktree.js';
import { consumeResumed, RESUME_FIRST_OUTPUT_MS } from '../streamDeadline.js';

export interface CodeTurnRequest {
  id: string;
  repoId: string;
  prompt: string;
  /** Claude Code session id to continue this repo session (conversation + files). */
  resume?: string;
}

export interface RunCodeTurnDeps {
  repos: RepoEntry[];
  executor: AgentExecutor;
  /** Serialize + send one wire message to the phone. */
  send: (obj: unknown) => void;
  signal?: AbortSignal;
  model?: string;
  /** Override the worktree base dir (tests point it at a temp dir). */
  baseDir?: string;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Run one coding turn (M7). Resolves the repo via the allowlist, then works in the
 * session's PERSISTENT worktree on the stable `lucid/<repoId>` branch at a stable
 * path — a fresh session (no `resume`) resets it to HEAD; a resumed one reuses it
 * so prior turns' commits (files) are present. Runs Claude Code there in auto mode
 * (streaming narration + tool_call events) and returns the turn's diff.
 *
 * Continuity has two halves that must agree: `req.resume` threads the *conversation*
 * via `--resume`, and the stable worktree path threads both the *files* (its branch)
 * and — critically — Claude Code's session store, which is keyed by cwd, so `--resume`
 * only resolves when every turn runs in the same directory. The worktree is left in
 * place between turns; the branch + worktree ARE the session's persistent state.
 */
export async function runCodeTurn(req: CodeTurnRequest, deps: RunCodeTurnDeps): Promise<void> {
  const { repos, executor, send, signal, model, baseDir } = deps;

  const repo = resolveRepo(req.repoId, repos);
  if (!repo) {
    send({ type: 'error', requestId: req.id, message: `Repo "${req.repoId}" isn't on this daemon's allowlist.` });
    return;
  }
  if (!executor.runStream) {
    send({ type: 'error', requestId: req.id, message: 'Coding needs a streaming executor.' });
    return;
  }

  let wt: Worktree;
  try {
    wt = await ensureSessionWorktree(repo.root, req.repoId, { fresh: !req.resume, baseDir });
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: `Could not prepare a worktree: ${msg(err)}` });
    return;
  }

  const runStream = executor.runStream.bind(executor);
  // Route one run event to the phone. A `done` also snapshots + commits the diff.
  const handle = async (ev: ExecutorStreamEvent): Promise<void> => {
    if (ev.type === 'delta') {
      send({ type: 'delta', requestId: req.id, text: ev.text });
    } else if (ev.type === 'tool_call') {
      send({ type: 'tool_call', requestId: req.id, name: ev.name, phase: ev.phase });
    } else if (ev.type === 'done') {
      const diff = await diffWorktree(wt).catch(() => '');
      // Commit onto the session's lucid/<repoId> branch so each turn's work
      // persists and the next turn (reusing this worktree) builds on it. The
      // user can `git checkout` it on the Mac. Apply/merge from the phone is #280.
      if (diff.trim()) await commitWorktree(wt, `Lucid: ${req.prompt.slice(0, 72)}`).catch(() => false);
      send({ type: 'code_result', requestId: req.id, branch: wt.branch, diff, summary: ev.text });
      send({ type: 'done', requestId: req.id, text: ev.text, sessionId: ev.sessionId, costUsd: ev.costUsd });
    }
  };
  const run = (resume: string | undefined, sig: AbortSignal | undefined) =>
    runStream({ userPrompt: req.prompt, cwd: wt.path, permissionMode: 'auto', model, resume, signal: sig });

  try {
    // Self-heal a dead resume handle (session pruned, or predating the stable-path
    // migration — its history lived under a now-gone cwd). Such a handle *hangs*
    // silently, so bound the resumed attempt with a first-output deadline; if it
    // yields nothing in time, retry as a fresh conversation in the SAME worktree so
    // files are preserved and a resumable session id is captured. A user cancel
    // (`signal.aborted`) must not retry.
    const resumed = req.resume
      ? await consumeResumed((sig) => run(req.resume, sig), handle, { signal, deadlineMs: RESUME_FIRST_OUTPUT_MS })
      : false;
    if (!resumed && !signal?.aborted) {
      for await (const ev of run(undefined, signal)) await handle(ev);
    }
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: msg(err) });
  }
  // The worktree is intentionally left in place — it's the session's home for the
  // next turn (stable cwd for --resume). Reset happens on the next fresh session.
}
