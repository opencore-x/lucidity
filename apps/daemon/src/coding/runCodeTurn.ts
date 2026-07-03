import type { AgentExecutor } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { createWorktree, diffWorktree, commitWorktree, removeWorktree, type Worktree } from './worktree.js';

export interface CodeTurnRequest {
  id: string;
  repoId: string;
  prompt: string;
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
 * Run one coding turn (M7). Resolves the repo via the allowlist, spins a throwaway
 * `git worktree` on a `lucid/<id>` branch off HEAD, runs Claude Code there in auto
 * mode (streaming narration + tool_call events), and on completion returns the diff.
 * The worktree is always removed at the end — v1 shows the diff; Apply/Discard is #280.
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

  const branch = `lucid/${req.id.slice(0, 8)}`;
  let wt: Worktree;
  try {
    wt = await createWorktree(repo.root, branch);
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: `Could not prepare a worktree: ${msg(err)}` });
    return;
  }

  let committed = false;
  try {
    for await (const ev of executor.runStream({
      userPrompt: req.prompt,
      cwd: wt.path,
      permissionMode: 'auto',
      model,
      signal,
    })) {
      if (ev.type === 'delta') {
        send({ type: 'delta', requestId: req.id, text: ev.text });
      } else if (ev.type === 'tool_call') {
        send({ type: 'tool_call', requestId: req.id, name: ev.name, phase: ev.phase });
      } else if (ev.type === 'done') {
        const diff = await diffWorktree(wt).catch(() => '');
        // Commit onto the lucid/<id> branch so the work persists — the user can
        // `git checkout` it on the Mac. Apply/merge from the phone is a follow-up (#280).
        if (diff.trim()) committed = await commitWorktree(wt, `Lucid: ${req.prompt.slice(0, 72)}`).catch(() => false);
        send({ type: 'code_result', requestId: req.id, branch, diff, summary: ev.text });
        send({ type: 'done', requestId: req.id, text: ev.text, sessionId: ev.sessionId, costUsd: ev.costUsd });
      }
    }
  } catch (err) {
    send({ type: 'error', requestId: req.id, message: msg(err) });
  } finally {
    // Keep the branch only if we committed something worth checking out.
    await removeWorktree(repo.root, wt, { keepBranch: committed });
  }
}
