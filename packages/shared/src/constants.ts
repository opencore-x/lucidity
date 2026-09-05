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
//
// M4 deliberately reuses this rather than introducing a parallel `AUTHOR_KIND`:
// the values would be identical, and two names for one concept is how the comment
// author-kind and the message sender-kind drift apart later.
export const SENDER_KINDS = ['human', 'agent'] as const;

// A social connection between two users. Directional (requester → addressee) but
// symmetric in effect: once 'accepted', either side may open a conversation. There
// is no 'declined' — a decline deletes the row, so the requester can ask again
// later and a refusal leaves no permanent record to read.
export const CONNECTION_STATUS_VALUES = ['pending', 'accepted'] as const;

// @handle rules. Handles are the public identifier for a user (invites, mentions,
// profile lookup), so they are lowercased-canonical: @Ankit and @ankit are the same
// handle, stored as 'ankit'. The DB holds the canonical form under a case-insensitive
// unique index; `normalizeHandle` is the single place that canonicalises.
export const HANDLE_MIN_LENGTH = 3;
// 20, matching the social concept's stated rule ("3–20 letters, numbers or
// underscores"). The DB column is varchar(30) and stays that way — a wider column with a
// narrower validator costs nothing and leaves room to relax the rule without a migration.
export const HANDLE_MAX_LENGTH = 20;

// Lowercase alphanumerics and underscores. Case is normalised before validation, so
// this pattern only ever sees canonical input — an uppercase handle is not rejected,
// it is lowercased first. Paired with a "not all underscores" refinement in
// HandleSchema, since '___' matches this but is not a name.
export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/;

// Handles that cannot be claimed. Two distinct reasons, both real:
//
// 1. Route collisions. Handles are meant to be linkable (lucidity.my/<handle>), and
//    the public share link already lives at lucidity.my/p/<id> — so 'p' MUST stay
//    reserved or a user could claim a handle that shadows every shared project.
//    The rest mirror current and plausible top-level paths.
// 2. Impersonation. 'lucid', 'luce', 'claude', 'support', 'admin' and friends would
//    let a user pose as the product or its agent inside a DM thread, which is exactly
//    the surface a mediated-chat feature makes dangerous.
//
// Kept as a flat list rather than a regex: it wants to be greppable and appendable.
export const HANDLE_RESERVED = [
  // Product / agent identities — impersonation surface
  'lucid',
  'luce',
  'lucidity',
  'claude',
  'anthropic',
  'agent',
  'bot',
  'assistant',
  'official',
  'team',
  'staff',
  'system',
  'root',
  'admin',
  'administrator',
  'moderator',
  'mod',
  // Contact / trust addresses
  'support',
  'help',
  'security',
  'abuse',
  'billing',
  'legal',
  'privacy',
  'terms',
  'contact',
  'info',
  'noreply',
  'no-reply',
  'postmaster',
  'webmaster',
  'hostmaster',
  // Route collisions — 'p' is load-bearing (public share links), see above
  'p',
  'api',
  'app',
  'www',
  'auth',
  'login',
  'logout',
  'signin',
  'signup',
  'me',
  'settings',
  'profile',
  'profiles',
  'user',
  'users',
  'chat',
  'chats',
  'inbox',
  'search',
  'today',
  'week',
  'tasks',
  'projects',
  'milestones',
  'notes',
  'code',
  'new',
  'edit',
  'delete',
  // Words that read as an audience rather than a person
  'all',
  'everyone',
  'here',
  'channel',
  'anonymous',
  'null',
  'undefined',
] as const;

/** Canonical form of a handle: trims, drops a leading '@', lowercases. The one place
 *  canonicalisation happens — validation, uniqueness and lookup all run on the output,
 *  so @Ankit, ankit and " @ANKIT " are the same handle. */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@+/, '').toLowerCase();
}

/** Whether a handle is on the reserved list. Expects an already-normalised handle. */
export function isReservedHandle(handle: string): boolean {
  return (HANDLE_RESERVED as readonly string[]).includes(handle);
}

// Organization roles. Four rungs, not RBAC — the same consumer-style call the
// project view/edit picker made. Ordered strongest-first, and `ORG_ROLE_RANK`
// below is what makes the capability→minimum-role map comparable.
//
//   owner  — billing, deleting the org, transferring ownership. Cannot be the
//            last one removed.
//   admin  — people, domains, imports. Everything except the owner-only list.
//   member — the default. Creates projects, invites if settings allow.
//   guest  — a contractor: scoped to explicit projects, and must not be able to
//            DISCOVER the org's other projects, only be denied them.
export const ORG_ROLE_VALUES = ['owner', 'admin', 'member', 'guest'] as const;

/** Higher outranks lower. Used to evaluate the capability→minimum-role map. */
export const ORG_ROLE_RANK: Record<(typeof ORG_ROLE_VALUES)[number], number> = {
  owner: 40,
  admin: 30,
  member: 20,
  guest: 10,
};

// Whether an email-domain match joins immediately or waits for an admin.
// 'request' is the default deliberately: a domain is verified by emailing a code
// to someone at it, which proves affiliation rather than ownership.
export const ORG_ENROLLMENT_MODE_VALUES = ['auto_join', 'request'] as const;

// An org's handle sits in the SAME namespace as a user's — lucidity.my/<handle>
// resolves to either a person or an organization, so the two can never collide.
// Same treatment as user handles: canonical lowercase, a reserved list, a
// case-insensitive unique index. The cross-table check lives in the API, since
// no single index can span users and organizations.
//
// Hyphens rather than underscores, because that's what company names look like
// — and since the charsets differ, 'open-core' can never shadow a user handle.
export const ORG_HANDLE_MIN_LENGTH = 2;
export const ORG_HANDLE_MAX_LENGTH = 60;

// Hyphens rather than underscores, matching what people expect of a company URL.
// No leading/trailing hyphen and no doubles, so 'neucleosoft' and '-neuc--soft-'
// can't both exist and read as the same thing.
export const ORG_HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Reserved org handles. Shares the handle list — an org named @support is exactly
 * the impersonation surface a user named @support would be — plus the words that
 * would collide with a top-level route.
 */
export const ORG_HANDLE_RESERVED = [...HANDLE_RESERVED, 'org', 'orgs', 'new', 'join'] as const;

/** Canonical form of an org handle: trims, lowercases, spaces and underscores to
 *  hyphens, drops anything else, collapses runs. Deriving a handle from a company
 *  name goes through here, so "Neucleosoft LLP" becomes 'neucleosoft-llp'. */
export function normalizeOrgHandle(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, ORG_HANDLE_MAX_LENGTH)
    .replace(/-$/, '');
}

// A project's key is the human-quotable half of a task's identifier: PROC-142.
// `tasks.taskNumber` has always been per-project, so the number existed — there
// was just nothing to say it out loud with. People quote these aloud and
// write them on paper, so short and unambiguous beats expressive.
export const PROJECT_KEY_MIN_LENGTH = 2;
export const PROJECT_KEY_MAX_LENGTH = 6;

/** Uppercase letters and digits, starting with a letter. No hyphens — the
 *  hyphen is the separator in PROC-142 and allowing it inside would make the
 *  identifier ambiguous to parse and to read aloud. */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}$/;

/**
 * Derive a key from a project name, the way Linear derives a team key rather
 * than asking for one.
 *
 * Initials for a multi-word name, the leading letters otherwise:
 *   "Open Passport Photo" -> OPP
 *   "Procurement"         -> PROC
 *   "opensociety"         -> OPEN
 *
 * Returns '' when there's nothing usable (an emoji-only name, say); the caller
 * decides what to do rather than getting a nonsense key.
 */
export function deriveProjectKey(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';

  const candidate =
    words.length > 1
      ? words.map((w) => w[0]!).join('')
      : words[0]!.slice(0, 4);

  const key = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PROJECT_KEY_MAX_LENGTH);
  // Must start with a letter, and two characters is the floor.
  if (!/^[A-Z]/.test(key)) return '';
  return key.length >= PROJECT_KEY_MIN_LENGTH ? key : '';
}

/** The identifier a person actually says: PROC-142. Null when either half is
 *  missing — an Inbox task has no project, so it has no key and no number. */
export function taskIdentifier(
  projectKey: string | null | undefined,
  taskNumber: number | null | undefined,
): string | null {
  if (!projectKey || taskNumber == null) return null;
  return `${projectKey}-${taskNumber}`;
}

/** Whether an org handle is reserved. Expects an already-normalised handle. */
export function isReservedOrgHandle(handle: string): boolean {
  return (ORG_HANDLE_RESERVED as readonly string[]).includes(handle);
}

/**
 * What an org can gate, and the weakest role allowed to do it by default.
 *
 * A map of capability → minimum role rather than a boolean per capability, which
 * is the shape Linear converged on after deprecating `allowMembersToInvite`,
 * `restrictTeamCreationToAdmins` and friends into one settings object. Gating
 * something new becomes a data change instead of a schema change, and it avoids
 * the usual drift into a dozen half-remembered flags.
 *
 * Defaults lean permissive for the things that grow a workspace and strict for
 * the things that reshape it. Slack gives ordinary members the ability to invite
 * on purpose — expansion depends on members inviting members, and locking that
 * to admins by default is how a workspace stops spreading.
 */
export const ORG_CAPABILITY_DEFAULTS = {
  /** Add someone to the org directly. */
  invitations: 'admin',
  /** Create a project inside the org. */
  projectCreation: 'member',
  /** Add or remove a verified email domain. */
  domainManagement: 'admin',
  /** Change the org name, avatar, and these settings. */
  orgSettings: 'admin',
  /** Rotate the shared join link. */
  inviteLink: 'admin',
} as const;

export type OrgCapability = keyof typeof ORG_CAPABILITY_DEFAULTS;

export const ORG_CAPABILITY_VALUES = Object.keys(
  ORG_CAPABILITY_DEFAULTS,
) as OrgCapability[];

/**
 * Does `role` clear the bar for `capability` in this org?
 *
 * `settings` is the org's raw jsonb. An unset or unrecognised value falls back
 * to the default rather than failing open — a typo'd settings blob should make
 * the app stricter, never looser.
 */
export function orgCapabilityAllows(
  settings: unknown,
  capability: OrgCapability,
  role: (typeof ORG_ROLE_VALUES)[number] | null,
): boolean {
  if (role === null) return false;
  const configured = (settings as Record<string, unknown> | null)?.[capability];
  const required =
    typeof configured === 'string' &&
    (ORG_ROLE_VALUES as readonly string[]).includes(configured)
      ? (configured as (typeof ORG_ROLE_VALUES)[number])
      : ORG_CAPABILITY_DEFAULTS[capability];
  return ORG_ROLE_RANK[role] >= ORG_ROLE_RANK[required];
}

// A single DM's ceiling. Generous for chat, bounded so a message can't be used as
// blob storage. Enforced in the schema so both the composer and the API agree.
export const MESSAGE_MAX_LENGTH = 4000;

// The profile bio. Deliberately a tagline, not an about-me — the concept's line is
// "Designer · building calm software" and the profile header is a doorway, not a
// dossier. 80 is roughly two thirds of a tweet: enough for a role and a sentence
// fragment, short enough that it stays one or two lines under the @handle on a phone.
// A longer limit would silently become a paragraph and wreck the header layout.
export const BIO_MAX_LENGTH = 80;

/** Canonical form of a bio: collapses internal whitespace (a pasted multi-line blurb
 *  would otherwise break the header) and turns an all-blank value into null, so
 *  "cleared" and "never set" are the same state rather than two. */
export function normalizeBio(input: string): string | null {
  const collapsed = input.replace(/\s+/g, ' ').trim();
  return collapsed.length > 0 ? collapsed : null;
}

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
// the bare aliases: when Anthropic ships a new Fable/Opus/Sonnet/Haiku the alias drifts until
// someone edits it here. Update this list at the same time, or drop `version` and go back to
// the bare name. (The durable fix is to read the resolved id out of the CLI's stream-json
// init event and report it with the daemon config; that's a feature, not a constant.)
export const CLAUDE_MODEL_OPTIONS = [
  {
    alias: 'fable',
    label: 'Fable',
    version: '5.1',
    blurb: 'Newest, on its own weekly limit',
  },
  {
    alias: 'opus',
    label: 'Opus',
    version: '5',
    blurb: 'For complex tasks',
  },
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

// How a journal segment was captured. 'voice' is the point of the feature; 'typed' is
// the fallback for a room too loud to talk in.
export const JOURNAL_SOURCES = ['voice', 'typed'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];

// A generous ceiling on one capture's transcript. Two minutes of speech is roughly 2,500
// characters, so this is ~8x the longest segment the roll-over in `useVoiceInput` can
// produce — big enough never to truncate a real thought, small enough to bound a bad
// client.
export const TRANSCRIPT_MAX_LENGTH = 20000;

// What the extractor can read out of a transcript.
//   activity   — something you did, sometimes with a number ("walked 8,201 steps")
//   mention    — a person, company or project that came up ("Jaquar", "the sauna project")
//   commitment — something you said you'd do, which #373 later asks you about
//   fact       — worth keeping but none of the above ("the quote came back too high")
export const JOURNAL_OBSERVATION_KINDS = [
  'activity',
  'mention',
  'commitment',
  'fact',
] as const;
export type JournalObservationKind = (typeof JOURNAL_OBSERVATION_KINDS)[number];

// Bump when the extractor's prompt or output shape changes in a way that makes older rows
// worth redoing. The sweep re-reads anything stamped with a different version, which is
// what makes retro-extraction — the reason raw transcripts are immutable — a one-line
// change rather than a migration.
export const EXTRACTOR_VERSION = '1';

// One queue for everything Lucid infers. Kinds get added here rather than growing a second
// queue — habits (M2 #61) will land as a third kind, not a parallel list.
export const PROPOSAL_KINDS = ['task', 'link', 'move'] as const;

/**
 * How sure a filing guess has to be before it's worth showing.
 *
 * A wrong proposal costs more than a missing one: the queue only works if saying
 * yes is usually right, and a run of bad guesses teaches people to stop reading
 * it — which loses the good ones too. Below this the task simply stays in Inbox,
 * where it was already sitting harmlessly.
 *
 * 0.7 is a starting point, not a measurement. `rejectionReason` is retained
 * precisely so this can be set against real decisions later.
 */
export const PROPOSAL_MIN_CONFIDENCE = 0.7;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const PROPOSAL_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_LINK_TARGETS = ['project', 'task'] as const;
export type ProposalLinkTarget = (typeof PROPOSAL_LINK_TARGETS)[number];

// Above this, a link is applied without asking. A mention resolving to a project you already
// have is the boring, obviously-right case, and asking about thirty of them a week is how a
// review queue gets switched off — the volume risk is the real risk in #370. Only genuinely
// new things (a commitment, a habit, a person) are ever queued.
export const LINK_AUTO_ACCEPT_CONFIDENCE = 0.8;

// A label is a short handle ("walked to the office"), not a sentence. Long enough for a
// real project name, short enough that a model that starts narrating gets rejected.
export const OBSERVATION_LABEL_MAX_LENGTH = 200;

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A journal day is keyed by the phone's LOCAL calendar date, sent as `YYYY-MM-DD`.
 *
 * The round-trip through `Date.UTC` is what rejects `2026-02-30`: JS normalises an
 * out-of-range day forward into the next month rather than failing, so the only proof a
 * date is real is that all three parts survive the trip unchanged. A regex alone accepts
 * the 30th of February quite happily.
 */
export function isValidLocalDate(value: string): boolean {
  if (!LOCAL_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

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
