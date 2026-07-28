export const TASK_STATUS_VALUES = [
  'pending',
  'in_progress',
  'completed',
  'blocked',
  'deferred',
] as const;

export const TASK_STATUS = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  BLOCKED: 'blocked',
  DEFERRED: 'deferred',
} as const;

export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 1000;

export const RECURRING_FREQUENCY_VALUES = [
  'daily',
  'weekly',
  'monthly',
  'yearly',
] as const;

export const COMMENT_SOURCE_VALUES = ['user', 'claude'] as const;
export const AI_REVIEW_DEPTH_VALUES = ['deep', 'light', 'none'] as const;

export const TIME_SESSION_DEVICE_VALUES = ['mobile', 'watch', 'web'] as const;

export const PROJECT_VISIBILITY_VALUES = [
  'private',
  'shared',
  'public',
] as const;
export const MEMBER_ACCESS_VALUES = ['view', 'edit'] as const;

// The current user's effective access to a project, resolved server-side and
// returned with each project so clients can gate edit affordances. 'owner' and
// 'edit' may mutate; 'view' is read-only.
export const PROJECT_ACCESS_VALUES = ['owner', 'edit', 'view'] as const;

// Who authored a turn. A shared primitive: the Lucid harness (M6) sets it on
// requests/messages, and M4 DM threads reuse it so an agent reply can later post
// into a human conversation under one `author_kind`. 'human' for now; real
// 'agent' turns ship with interactive chat.
export const SENDER_KINDS = ['human', 'agent'] as const;

// The capabilities Lucid exposes over the harness, satisfied identically by both
// transports — the local daemon gateway (free) and the hosted Pro server. `code`
// (M7) drives Claude Code in a repo on the user's machine. `getConfig`/`setConfig`
// let the phone read and edit the daemon's own config (Daemon Settings). `pull`
// re-fetches an interrupted turn's frames from the daemon's durable turn log
// (`sinceSeq` onward) so a dropped reply is recovered, never re-run.
export const HARNESS_REQUEST_KINDS = [
  'ask',
  'briefing',
  'journal',
  'code',
  'repos',
  'prs',
  'clone',
  'cancel',
  'pull',
  'getConfig',
  'setConfig',
  'incident',
  // Conductor (fleet of coding agents): `plan` decomposes a goal into workers (returns a
  // fan-out plan, runs no code); `run` executes an approved plan — one isolated worker
  // worktree per subtask, dispatched in merge order, integrated back onto lucid/<repo>.
  'conduct',
  // Phone asks for the Dashboard's attention board (#320) — returns the cached one when it's
  // still fresh, otherwise composes a new one.
  'attention',
  // Phone ships a per-utterance capture of the Kokoro TTS pipeline so a Claude session can
  // localize where it drops words / collapses pauses (voice diagnostics).
  'voice-diag',
] as const;

// Reasoning-effort levels the Claude Code CLI accepts (ascending). Mirrored on the
// daemon (`EFFORT_LEVELS` in its config) — kept here too so the phone's picker and the
// wire schema share one list; the daemon re-validates authoritatively on write.
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

// Model aliases the daemon passes straight to `claude -p --model <alias>`. Only these are
// known-good on the subscription path, so the phone offers exactly this set (splicing in
// the live value if a machine is configured to something else). Labels/blurbs are cosmetic.
//
// A bare alias (`opus`/`sonnet`/`haiku`) silently follows whatever the CLI currently resolves
// it to — so `opus` tracks the latest Opus (now Opus 5). To keep an older release selectable
// even after the alias moves on, we pin it with its full model id (`claude-opus-4-8`), which
// the CLI accepts verbatim and never re-resolves. `opus` is the coding default (see the
// daemon's `codeModel`), so a repo turn rides the newest Opus without anyone editing config.
//
// `version` is a HAND-MAINTAINED display string, and the one thing here that can go stale on
// the bare aliases: when Anthropic ships a new Opus/Sonnet/Haiku the alias drifts until
// someone edits it here. Update this list at the same time, or drop `version` and go back to
// the bare name. (The durable fix is to read the resolved id out of the CLI's stream-json
// init event and report it with the daemon config; that's a feature, not a constant.)
export const CLAUDE_MODEL_OPTIONS = [
  { alias: 'opus', label: 'Opus', version: '5', blurb: 'Newest, for complex tasks' },
  {
    alias: 'claude-opus-4-8',
    label: 'Opus',
    version: '4.8',
    blurb: 'Previous Opus',
  },
  {
    alias: 'sonnet',
    label: 'Sonnet',
    version: '5',
    blurb: 'Balanced for everyday work',
  },
  {
    alias: 'haiku',
    label: 'Haiku',
    version: '4.5',
    blurb: 'Fastest for quick answers',
  },
] as const;

// Reasoning-effort levels with display labels/blurbs for the phone's picker (values are
// `EFFORT_LEVELS`). `high` is the CLI default. "Extra" is the friendly name for `xhigh`.
export const EFFORT_OPTIONS = [
  { value: 'low', label: 'Low', blurb: 'Fastest, least thorough' },
  { value: 'medium', label: 'Medium', blurb: 'Quick, some reasoning' },
  { value: 'high', label: 'High', blurb: 'The balanced default' },
  { value: 'xhigh', label: 'Extra', blurb: 'Deeper reasoning' },
  { value: 'max', label: 'Max', blurb: 'Most thorough, slowest' },
] as const;

/** Friendly label for a model alias, versioned — "Opus 4.8" rather than a bare "Opus", so the
 *  composer says which model is actually answering. Falls back to the raw alias for a machine
 *  configured to something outside the known set. */
export function claudeModelLabel(alias: string): string {
  const m = CLAUDE_MODEL_OPTIONS.find((o) => o.alias === alias);
  return m ? `${m.label} ${m.version}` : alias;
}

/** Friendly label for an effort level; unset (null) reads as the CLI default, "High". */
export function effortLabel(value: string | null | undefined): string {
  return EFFORT_OPTIONS.find((e) => e.value === value)?.label ?? 'High';
}

// The daemon's user-facing delivery channels (macOS notification vs stdout). Mirror of
// the daemon's own `DELIVERY_CHANNELS`; the daemon re-validates on write.
export const DELIVERY_CHANNELS = ['macos', 'stdout'] as const;

// How much of the machine Lucid's interactive chat may touch. `off` = the caged
// talking head (no shell, no file writes — the default). `auto` = "Puny God": real
// Bash + file edits under Claude Code's auto permission mode (destructive commands
// still classifier-blocked), scoped to `shellCwd`. `danger` = "God mode":
// bypass-permissions, nothing blocked — reserved, opt-in via config.json only, and
// meant to pair with the phone-approval bridge before it's surfaced in the app. Only
// the interactive chat honours this; the unattended cron jobs stay tool-less.
export const AGENT_MODES = ['off', 'auto', 'danger'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

// The lifecycle of one conductor worker (a fan-out lane), as the Fleet board renders it.
// `queued` = created, waiting on a merge-order dependency or a parallel-cap slot; `working` =
// its code turn is streaming; `review` = done, its diff is waiting for the user; `merged` =
// integrated onto the fleet branch; `blocked` = paused for an approval or a merge conflict;
// `failed` = its turn errored. Mapped to Lucidity task status by the dogfood helper
// (pending/in_progress/blocked/completed), since a worker IS a subtask.
export const WORKER_STATUSES = [
  'queued',
  'working',
  'review',
  'merged',
  'blocked',
  'failed',
] as const;
export type WorkerStatus = (typeof WORKER_STATUSES)[number];

// Config fields the daemon wires once at startup (scheduler, notifier, MCP), so editing
// them only takes effect after a daemon restart. The phone reads this to decide when a
// change needs the "Save & restart Lucid" flow; everything else applies live.
export const DAEMON_RESTART_FIELDS = [
  'briefingTime',
  'weeklyReview',
  'weeklyReviewDay',
  'weeklyReviewTime',
  'delivery',
  'machineName',
  'timezone',
  'capabilities',
  'agentMode',
] as const;

// The phone's answer to an approval request during a `code` turn (M7 permission
// bridge): a mutating/risky tool call auto mode escalated to the human.
export const APPROVAL_DECISIONS = ['allow', 'deny'] as const;

// Where a `code` turn does its work (#121). 'worktree' runs in a linked worktree on a
// `lucid/<repoId>` branch cut from HEAD, so the user's real checkout is untouched.
// 'in-place' runs in the checkout itself, on whatever branch is live, so Lucid can build
// on uncommitted work — and only where the daemon's `allowInPlace` permits it.
//
// Two different "defaults", don't conflate them: a turn that omits `mode` on the wire is
// read as 'worktree' (a daemon must never guess its way into someone's checkout), while the
// phone's default for a repo the user hasn't chosen for is 'in-place'. The phone always
// sends `mode` explicitly, so the wire default only ever catches an old or non-phone client.
export const WORKSPACE_MODES = ['worktree', 'in-place'] as const;
