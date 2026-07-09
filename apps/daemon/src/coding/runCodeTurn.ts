import type { AgentExecutor, ExecutorStreamEvent } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { ensureSessionWorktree, diffWorktree, commitWorktree, type Worktree } from './worktree.js';
import { consumeResumed, isAbortError, RESUME_CODE_FIRST_OUTPUT_MS, STREAM_IDLE_MS } from '../streamDeadline.js';

/** Absolute backstop for one coding turn, handed to the executor as its hard cap so
 *  its DEFAULT 120s wall-clock timeout can't fire mid-stream and kill an actively
 *  coding turn (planning + many tool calls easily runs past 2 minutes). The real
 *  hung-turn protection is the idle deadline below, which resets on every streamed
 *  event; this only bounds a truly runaway process. Kept under Node's setTimeout
 *  ceiling (~24.8 days) so it stays a real timer. */
const CODE_TURN_MAX_MS = 60 * 60_000;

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
  /** First-output deadline (ms) for a resumed run before it's treated as a dead handle. Test seam. */
  firstOutputDeadlineMs?: number;
  /** Idle deadline (ms): reset on every streamed event; a silent gap this long aborts the turn. Test seam. */
  idleMs?: number;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Longest git subject we'll emit, prefix included — the usual 72-column convention. */
const SUBJECT_MAX = 72;
const SUBJECT_PREFIX = 'Lucid: ';

/** First non-empty line, stripped of the markdown Lucid narrates in (heading hashes, bullet
 *  and quote markers, list numbering, bold/italic runs, backticks) and collapsed to one line. */
function firstProseLine(text: string): string {
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/^\s*(?:[#>]+|[-*+]|\d+[.)])\s*/, '')
      .replace(/[*_`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (line) return line;
  }
  return '';
}

/** Cap at `max` chars without splitting a word, and drop a trailing period. */
function clampSubject(text: string, max: number): string {
  let s = text.length <= max ? text : text.slice(0, max + 1).replace(/\s+\S*$/, '').slice(0, max);
  s = s.replace(/[.,;:]+$/, '');
  return s;
}

/**
 * The commit message for one coding turn. The subject is Lucid's own summary of what it
 * did; the body is the prompt that asked for it, so the commit still says why it exists.
 *
 * Deriving the subject from the prompt (as this once did) produced garbage: a raw slice cut
 * mid-word, and — because a prompt's own newline landed inside the slice — a stray second
 * line that git read as a body with no blank line before it. Anything reaching `git commit`
 * here must be subject / blank / body, in that order.
 */
export function codeCommitMessage(prompt: string, summary: string): string {
  const headline = firstProseLine(summary) || firstProseLine(prompt) || 'coding turn';
  const subject = SUBJECT_PREFIX + clampSubject(headline, SUBJECT_MAX - SUBJECT_PREFIX.length);
  const body = prompt.trim();
  return body ? `${subject}\n\n${body}\n` : `${subject}\n`;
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
  const firstOutputMs = deps.firstOutputDeadlineMs ?? RESUME_CODE_FIRST_OUTPUT_MS;
  const idleMs = deps.idleMs ?? STREAM_IDLE_MS;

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
  // Set once we abandon the resume and restart fresh: the `done` we emit then came from a
  // memoryless session, so we flag it for the phone (see the fallback branch below).
  let fellBackToFresh = false;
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
      if (diff.trim()) await commitWorktree(wt, codeCommitMessage(req.prompt, ev.text)).catch(() => false);
      send({ type: 'code_result', requestId: req.id, branch: wt.branch, diff, summary: ev.text });
      send({
        type: 'done',
        requestId: req.id,
        text: ev.text,
        sessionId: ev.sessionId,
        costUsd: ev.costUsd,
        ...(fellBackToFresh ? { freshStart: true } : {}),
      });
    }
  };
  const run = (resume: string | undefined, sig: AbortSignal | undefined) =>
    // `timeoutMs` overrides the executor's default 120s wall-clock cap with a wide
    // backstop; a coding turn is idle-guarded here instead (see CODE_TURN_MAX_MS).
    runStream({ userPrompt: req.prompt, cwd: wt.path, permissionMode: 'auto', model, resume, signal: sig, timeoutMs: CODE_TURN_MAX_MS });

  try {
    // Self-heal a dead resume handle (session pruned, or predating the stable-path
    // migration — its history lived under a now-gone cwd). Such a handle *hangs*
    // silently, so bound the resumed attempt with a first-output deadline; if it
    // yields nothing in time, retry as a fresh conversation in the SAME worktree so
    // files are preserved and a resumable session id is captured. A user cancel
    // (`signal.aborted`) must not retry. Both paths carry an idle deadline (resets on
    // every streamed event) so a long-but-active turn runs freely while a genuinely
    // silent hang is still bounded.
    const resumed = req.resume
      ? await consumeResumed((sig) => run(req.resume, sig), handle, { signal, deadlineMs: firstOutputMs, idleMs })
      : false;
    if (!resumed && !signal?.aborted) {
      // The resume yielded nothing → we're about to answer from a fresh, memoryless session.
      // Flag it only when the user actually expected continuity (had a resume handle), so the
      // phone can surface "started a new thread" rather than silently losing the conversation.
      fellBackToFresh = Boolean(req.resume);
      await consumeResumed((sig) => run(undefined, sig), handle, { signal, deadlineMs: idleMs, idleMs });
    }
  } catch (err) {
    // A deadline/cancel abort surfaces as an AbortError whose message is the literal
    // "The operation was aborted". Never forward that to the phone — the turn already
    // streamed what it produced; end it quietly rather than as a scary error.
    if (isAbortError(err)) return;
    send({ type: 'error', requestId: req.id, message: msg(err) });
  }
  // The worktree is intentionally left in place — it's the session's home for the
  // next turn (stable cwd for --resume). Reset happens on the next fresh session.
}
