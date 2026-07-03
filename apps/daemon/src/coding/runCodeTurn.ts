import type { AgentExecutor } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { createWorktree, diffWorktree, commitWorktree, removeWorktree, type Worktree } from './worktree.js';

export interface CodeTurnRequest {
  id: string;
  repoId: string;
  prompt: string;
  /** Claude Code session id to continue this repo session (conversation + files). */
  resume?: string;
}

/** A git branch segment from a repo id — keeps the session branch name valid + stable. */
function branchForRepo(repoId: string): string {
  return `lucid/${repoId.replace(/[^A-Za-z0-9._-]/g, '-')}`;
}

export interface RunCodeTurnDeps {
  repos: RepoEntry[];
  executor: AgentExecutor;
  /** Serialize + send one wire message to the phone. */
  send: (obj: unknown) => void;
  signal?: AbortSignal;
  model?: string;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Run one coding turn (M7). Resolves the repo via the allowlist, attaches a
 * `git worktree` on the session's stable `lucid/<repoId>` branch (created off HEAD
 * on the first turn; re-attached on resume so prior turns' commits are present),
 * runs Claude Code there in auto mode (streaming narration + tool_call events), and
 * on completion returns the diff. `req.resume` threads the conversation via
 * `--resume`; the session branch threads the files. The worktree is torn down each
 * turn but the branch is kept (it IS the session's persistent state).
 */
export async function runCodeTurn(req: CodeTurnRequest, deps: RunCodeTurnDeps): Promise<void> {
  const { repos, executor, send, signal, model } = deps;

  const repo = resolveRepo(req.repoId, repos);
  if (!repo) {
    send({ type: 'error', requestId: req.id, message: `Repo "${req.repoId}" isn't on this daemon's allowlist.` });
    return;
  }
  if (!executor.runStream) {
    send({ type: 'error', requestId: req.id, message: 'Coding needs a streaming executor.' });
    return;
  }

  const branch = branchForRepo(req.repoId);
  let wt: Worktree;
  try {
    wt = await createWorktree(repo.root, branch, { existing: Boolean(req.resume) });
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: `Could not prepare a worktree: ${msg(err)}` });
    return;
  }

  try {
    for await (const ev of executor.runStream({
      userPrompt: req.prompt,
      cwd: wt.path,
      permissionMode: 'auto',
      model,
      resume: req.resume,
      signal,
    })) {
      if (ev.type === 'delta') {
        send({ type: 'delta', requestId: req.id, text: ev.text });
      } else if (ev.type === 'tool_call') {
        send({ type: 'tool_call', requestId: req.id, name: ev.name, phase: ev.phase });
      } else if (ev.type === 'done') {
        const diff = await diffWorktree(wt).catch(() => '');
        // Commit onto the session's lucid/<repoId> branch so each turn's work
        // persists and the next turn (which re-attaches this branch) sees it. The
        // user can `git checkout` it on the Mac. Apply/merge from the phone is #280.
        if (diff.trim()) await commitWorktree(wt, `Lucid: ${req.prompt.slice(0, 72)}`).catch(() => false);
        send({ type: 'code_result', requestId: req.id, branch, diff, summary: ev.text });
        send({ type: 'done', requestId: req.id, text: ev.text, sessionId: ev.sessionId, costUsd: ev.costUsd });
      }
    }
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: msg(err) });
  } finally {
    // Always keep the branch — it's the session's persistent state that the next
    // turn re-attaches. Only the (throwaway) worktree directory is removed.
    await removeWorktree(repo.root, wt, { keepBranch: true });
  }
}
