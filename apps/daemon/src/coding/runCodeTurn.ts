import type { AgentExecutor, AgentProvider, ExecutorStreamEvent } from '@lucidity/runtime';
import type { ProviderHandoff } from '@lucidity/shared';
import {
  parseAgentCommand,
  type WorkspaceMode,
  type HarnessImage,
} from '@lucidity/shared';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import {
  ensureWorkspace,
  snapshotTree,
  turnChanges,
  commitWorkspace,
  recordTurnSnapshot,
  type Workspace,
} from './worktree.js';
import {
  consumeResumed,
  isAbortError,
  RESUME_CODE_FIRST_OUTPUT_MS,
  RESUME_CODE_LIVE_FIRST_OUTPUT_MS,
  STREAM_IDLE_MS,
} from '../streamDeadline.js';
import { claudeSessionExists } from './claudeSession.js';
import { handoffPrompt } from '../handoff.js';

/** Absolute backstop for one coding turn, handed to the executor as its hard cap so
 *  its DEFAULT 120s wall-clock timeout can't fire mid-stream and kill an actively
 *  coding turn (planning + many tool calls easily runs past 2 minutes). The real
 *  hung-turn protection is the idle deadline below, which resets on every streamed
 *  event; this only bounds a truly runaway process. Kept under Node's setTimeout
 *  ceiling (~24.8 days) so it stays a real timer. */
const CODE_TURN_MAX_MS = 60 * 60_000;

/** Sent with EVERY in-place turn, including resumes and fresh retries. Some executors
 * bind their system prompt when a session starts, so a system-only instruction would
 * leave existing chats on the old behavior. Keep req.prompt itself unchanged for the
 * phone, recovery snapshots, and commit-message bodies. */
const IN_PLACE_CODING_WORKFLOW = `Lucidity coding workflow for this checkout:
Local git commits are authorized by default for requests that change code. As each coherent change is completed and relevant checks pass, proactively make a focused commit with a descriptive message. Commit regularly during multi-change conversations; do not wait for the conversation to end or ask whether to commit.
The user's explicit instructions, including instructions from earlier turns to skip or delay commits, override this default. Questions, reviews, and planning alone do not call for a commit.
Before editing, inspect the current branch, git status, and existing staged and unstaged changes. Preserve pre-existing work. Stage only your changes using specific paths or hunks; do not sweep unrelated edits or untracked files into a commit. If your edits overlap someone else's unfinished work and cannot be separated safely, leave those edits uncommitted and explain why.
Review the staged diff before committing. Keep unfinished or failing changes uncommitted and explain any blocked checks or commit failures. Verify the commit succeeded before reporting its hash. Do not push, amend existing commits, rewrite history, or switch branches unless the user requests it.
The daemon saves a recovery snapshot after the turn; that snapshot does not replace your local commits.`;

export interface CodeTurnRequest {
  id: string;
  repoId: string;
  prompt: string;
  /** Photos attached to the request (e.g. a screenshot of the bug), passed to the model as vision. */
  images?: HarnessImage[];
  /** Claude Code session id to continue this repo session (conversation + files). */
  resume?: string;
  /** New session on this provider instead of the configured one. Ignored with `resume`. */
  provider?: AgentProvider;
  /** The conversation moving over from the other provider. Keeps the workspace as it is. */
  handoff?: ProviderHandoff;
  /** Conductor worker id (the fleet subtask's id). Present → this turn runs in the
   *  worker's isolated `fleet/<repo>/<workerId>` worktree instead of the bare repo
   *  session, so N workers code the same repo in parallel. Absent → the classic
   *  single-session turn, unchanged. */
  workerId?: string;
  /** Where to work (#121). Absent → `worktree`. */
  mode?: WorkspaceMode;
  /** The branch the phone showed the user when they sent this. Checked against reality
   *  for an in-place turn; ignored otherwise. Absent → no check. */
  expectedBranch?: string;
}

export interface RunCodeTurnDeps {
  repos: RepoEntry[];
  executor: AgentExecutor;
  mcp?: import('@lucidity/runtime').ExecutorRunInput['mcp'];
  /** Record an unattended run's branch before inference so failures remain recoverable. */
  onWorkspace?: (workspace: { branch: string }) => void;
  onApproval?: import('@lucidity/runtime').ExecutorRunInput['onApproval'];
  /** Serialize + send one wire message to the phone. */
  send: (obj: unknown) => void;
  signal?: AbortSignal;
  model?: string;
  /** Reasoning-effort (`--effort`) for the coding turn. Falls back to the executor default. */
  effort?: string;
  /** Whether this daemon permits `in-place` turns at all. Default false — the caller
   *  passes the config's `allowInPlace`, so a machine can refuse outright. */
  allowInPlace?: boolean;
  /** Override the worktree base dir (tests point it at a temp dir). */
  baseDir?: string;
  /** First-output deadline (ms) for a resumed run before it's treated as a dead handle. Test seam. */
  firstOutputDeadlineMs?: number;
  /** Idle deadline (ms): reset on every streamed event; a silent gap this long aborts the turn. Test seam. */
  idleMs?: number;
  /** Home dir Claude Code's session store lives under (`<home>/.claude/projects/...`). Test seam. */
  claudeHome?: string;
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
  let s =
    text.length <= max
      ? text
      : text
          .slice(0, max + 1)
          .replace(/\s+\S*$/, '')
          .slice(0, max);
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
  const headline =
    firstProseLine(summary) || firstProseLine(prompt) || 'coding turn';
  const subject =
    SUBJECT_PREFIX +
    clampSubject(headline, SUBJECT_MAX - SUBJECT_PREFIX.length);
  const body = prompt.trim();
  return body ? `${subject}\n\n${body}\n` : `${subject}\n`;
}

/**
 * Run one coding turn (M7). Resolves the repo via the allowlist, then works in the
 * session's workspace — by default the PERSISTENT worktree on the stable
 * `lucid/<repoId>` branch at a stable path, where a fresh session (no `resume`)
 * resets to HEAD and a resumed one reuses it so prior turns' commits are present.
 * In `in-place` mode (#121) the workspace is the user's checkout itself, on its live
 * branch, so Lucid picks up their uncommitted work. Runs Claude Code in auto mode
 * (streaming narration + tool_call events) and returns the turn's diff.
 *
 * Continuity has two halves that must agree: `req.resume` threads the *conversation*
 * via `--resume`, and a stable cwd threads both the *files* and — critically — Claude
 * Code's session store, which is keyed by cwd, so `--resume` only resolves when every
 * turn runs in the same directory. Both modes have a stable cwd, but they are DIFFERENT
 * directories, so switching mode strands the old session id; the phone starts a fresh
 * conversation on a switch, and the first-output deadline below catches it if it doesn't.
 */
export async function runCodeTurn(
  req: CodeTurnRequest,
  deps: RunCodeTurnDeps,
): Promise<void> {
  const { repos, executor, send, signal, model, effort, baseDir } = deps;
  const idleMs = deps.idleMs ?? STREAM_IDLE_MS;
  const mode: WorkspaceMode = req.mode ?? 'worktree';
  const command = parseAgentCommand(req.prompt);
  // Skills are real coding turns. Only conversation controls skip file-result handling.
  const maintenance = command && [
    'compact', 'clear', 'reset', 'new', 'context', 'usage', 'cost', 'stats', 'status', 'rename', 'name',
  ].includes(command.name);
  if (command && !req.resume) {
    send({
      type: 'error',
      requestId: req.id,
      message: 'Start a conversation before using commands.',
    });
    return;
  }

  const repo = resolveRepo(req.repoId, repos);
  if (!repo) {
    send({
      type: 'error',
      requestId: req.id,
      message: `Repo "${req.repoId}" isn't on this daemon's allowlist.`,
    });
    return;
  }
  if (mode === 'in-place' && !deps.allowInPlace) {
    send({
      type: 'error',
      requestId: req.id,
      message: 'This machine does not allow coding directly in a checkout.',
    });
    return;
  }
  if (!executor.runStream) {
    send({
      type: 'error',
      requestId: req.id,
      message: 'Coding needs a streaming executor.',
    });
    return;
  }

  // Prepare the workspace, then snapshot it BEFORE the model runs. In-place that
  // snapshot is the user's tree, uncommitted work and all — diffing against it is
  // what keeps their work out of this turn's diff and out of its commit.
  let ws: Workspace;
  let baseTree: string;
  try {
    ws = await ensureWorkspace(repo.root, req.repoId, {
      mode,
      // A handoff continues the same conversation on another provider, so the previous one's
      // work has to still be there.
      fresh: !req.resume && !req.handoff,
      baseDir,
      workerId: req.workerId,
    });
  } catch (err) {
    send({
      type: 'error',
      requestId: req.id,
      message: `Could not prepare a workspace: ${msg(err)}`,
    });
    return;
  }

  // The phone's repo list is a cache, so expectedBranch can be stale. Continue on
  // the live checkout and flag movedFrom for the phone's non-blocking notice. The
  // in-place workflow tells the agent to inspect that branch before editing and
  // committing; it must not switch branches to match stale phone state.
  deps.onWorkspace?.({ branch: ws.branch });
  const movedFrom =
    ws.mode === 'in-place' &&
    req.expectedBranch &&
    req.expectedBranch !== ws.branch
      ? req.expectedBranch
      : undefined;

  try {
    baseTree = await snapshotTree(ws);
  } catch (err) {
    send({
      type: 'error',
      requestId: req.id,
      message: `Could not read the workspace: ${msg(err)}`,
    });
    return;
  }

  // A resumed handle whose Claude Code session is present on disk is LIVE — a slow first
  // token is it planning, not a dead handle hanging — so give it a generous budget before
  // conceding a memoryless fresh restart (#107, monitored in #139); the phone keeps it recoverable for
  // 30 min meanwhile. An unbacked (pruned / cwd-migrated) handle keeps the tight 90s bound,
  // which is really a dead-hang escape. A `deps` override wins outright (tests).
  const firstOutputMs =
    deps.firstOutputDeadlineMs ??
    (executor.strictResume || (req.resume && claudeSessionExists(ws.path, req.resume, deps.claudeHome))
      ? RESUME_CODE_LIVE_FIRST_OUTPUT_MS
      : RESUME_CODE_FIRST_OUTPUT_MS);

  const runStream = executor.runStream.bind(executor);
  // Set once we abandon the resume and restart fresh: the `done` we emit then came from a
  // memoryless session, so we flag it for the phone (see the fallback branch below).
  let fellBackToFresh = false;
  // Route one run event to the phone. A `done` also snapshots the diff, and — in worktree
  // mode only — commits it.
  const handle = async (ev: ExecutorStreamEvent): Promise<void> => {
    if (ev.type === 'session') {
      deps.send({ type: 'session', requestId: req.id, sessionId: ev.sessionId });
    } else if (ev.type === 'delta') {
      send({ type: 'delta', requestId: req.id, text: ev.text });
    } else if (ev.type === 'tool_call') {
      send({
        type: 'tool_call',
        requestId: req.id,
        name: ev.name,
        phase: ev.phase,
      });
    } else if (ev.type === 'done') {
      if (maintenance) {
        send({ ...ev, requestId: req.id });
        return;
      }
      const { diff, paths, tree } = await turnChanges(ws, baseTree).catch(
        () => ({ diff: '', paths: [] as string[], tree: '' }),
      );
      // In-place commits belong to the agent's workflow: it can group completed
      // changes, separate existing edits, and honor requests to leave work uncommitted.
      // Keep the recovery snapshot whether it committed or not. A daemon commit here
      // would blindly include whole files and override those decisions.
      // Worktrees retain their path-scoped fallback commit for session durability (#119).
      if (diff.trim()) {
        if (ws.mode === 'in-place') {
          await recordTurnSnapshot(
            ws,
            req.repoId,
            tree,
            codeCommitMessage(req.prompt, ev.text),
          ).catch(() => null);
        } else {
          await commitWorkspace(
            ws,
            codeCommitMessage(req.prompt, ev.text),
            paths,
          ).catch(() => false);
        }
      }
      send({
        type: 'code_result',
        requestId: req.id,
        branch: ws.branch,
        diff,
        summary: ev.text,
        mode: ws.mode,
        ...(movedFrom ? { movedFrom } : {}),
      });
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
  const prompt =
    req.handoff && !req.resume ? handoffPrompt(req.prompt, req.handoff, { coding: true }) : req.prompt;
  const run = (resume: string | undefined, sig: AbortSignal | undefined) =>
    // `timeoutMs` overrides the executor's default 120s wall-clock cap with a wide
    // backstop; a coding turn is idle-guarded here instead (see CODE_TURN_MAX_MS).
    runStream({
      userPrompt:
        ws.mode === 'in-place' && !command
          ? `${IN_PLACE_CODING_WORKFLOW}\n\nUser request:\n${prompt}`
          : prompt,
      ...(command && ws.mode === 'in-place' ? { systemPrompt: IN_PLACE_CODING_WORKFLOW } : {}),
      requestId: req.id,
      onApproval: deps.onApproval,
      images: req.images,
      cwd: ws.path,
      permissionMode: 'auto',
      mcp: deps.mcp,
      model,
      effort,
      resume,
      provider: resume ? undefined : req.provider,
      signal: sig,
      timeoutMs: CODE_TURN_MAX_MS,
    });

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
      ? await consumeResumed((sig) => run(req.resume, sig), handle, {
          signal,
          deadlineMs: firstOutputMs,
          idleMs,
          // A resume that errors before output (session pruned, or created under a now-gone
          // cwd) is a dead handle — fall through to a fresh turn in the same worktree.
          recoverErrors: !executor.strictResume,
          strict: executor.strictResume,
        })
      : false;
    if (!resumed && !signal?.aborted) {
      // The resume yielded nothing → we're about to answer from a fresh, memoryless session.
      // Flag it only when the user actually expected continuity (had a resume handle), so the
      // phone can surface "started a new thread" rather than silently losing the conversation.
      fellBackToFresh = Boolean(req.resume);
      await consumeResumed((sig) => run(undefined, sig), handle, {
        signal,
        deadlineMs: idleMs,
        idleMs,
        strict: executor.strictResume,
      });
    }
  } catch (err) {
    // A deadline/cancel abort surfaces as an AbortError whose message is the literal
    // "The operation was aborted". Never forward that to the phone — the turn already
    // streamed what it produced; end it quietly rather than as a scary error.
    if (isAbortError(err)) {
      // A conductor worker streams under `requestId === workerId`, and the phone registers that
      // lane with NO first-token timeout — it relies on a terminal frame to settle. A silent
      // return would leave the lane spinning forever, so emit a `cancelled` for a worker turn.
      // A normal (bare) code turn stays silent: its grace window / pull recovery owns an abort.
      if (req.workerId) send({ type: 'cancelled', requestId: req.id });
      return;
    }
    send({ type: 'error', requestId: req.id, message: msg(err) });
  }
  // A worktree is intentionally left in place — it's the session's home for the next
  // turn (stable cwd for --resume). Reset happens on the next fresh session. In-place
  // there is nothing to tear down; the workspace is the user's checkout.
}
