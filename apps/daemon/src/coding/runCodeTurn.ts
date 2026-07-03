import type { AgentExecutor } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { ensureSessionWorktree, diffWorktree, commitWorktree, type Worktree } from './worktree.js';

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
  // Drive one Claude Code run into the phone. Returns whether it produced anything —
  // a resumed run whose session id is unknown ends silently (no output, no done), the
  // signal we use to self-heal below.
  async function drive(resume: string | undefined): Promise<{ sawOutput: boolean }> {
    let sawOutput = false;
    for await (const ev of runStream({ userPrompt: req.prompt, cwd: wt.path, permissionMode: 'auto', model, resume, signal })) {
      if (ev.type === 'delta') {
        sawOutput = true;
        send({ type: 'delta', requestId: req.id, text: ev.text });
      } else if (ev.type === 'tool_call') {
        sawOutput = true;
        send({ type: 'tool_call', requestId: req.id, name: ev.name, phase: ev.phase });
      } else if (ev.type === 'done') {
        sawOutput = true;
        const diff = await diffWorktree(wt).catch(() => '');
        // Commit onto the session's lucid/<repoId> branch so each turn's work
        // persists and the next turn (reusing this worktree) builds on it. The
        // user can `git checkout` it on the Mac. Apply/merge from the phone is #280.
        if (diff.trim()) await commitWorktree(wt, `Lucid: ${req.prompt.slice(0, 72)}`).catch(() => false);
        send({ type: 'code_result', requestId: req.id, branch: wt.branch, diff, summary: ev.text });
        send({ type: 'done', requestId: req.id, text: ev.text, sessionId: ev.sessionId, costUsd: ev.costUsd });
      }
    }
    return { sawOutput };
  }

  try {
    const first = await drive(req.resume);
    // Self-heal a dead resume handle (session pruned, or predating the stable-path
    // migration — its history lived under a now-gone cwd). Retry as a fresh
    // conversation in the SAME worktree so files are preserved; the new turn
    // captures a fresh session id the phone will resume cleanly from here on.
    if (!first.sawOutput && req.resume) await drive(undefined);
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: msg(err) });
  }
  // The worktree is intentionally left in place — it's the session's home for the
  // next turn (stable cwd for --resume). Reset happens on the next fresh session.
}
