import { effectiveModelLoadouts, legacyModelFields, normalizeModelLoadoutPatch } from './models/loadouts.js';
import { resolveSessionRetention, type SessionRetention } from '@lucidity/runtime';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  statSync,
} from 'node:fs';
import {
  AGENT_MODES,
  BATCH_INSTRUCTIONS_MAX,
  DEFAULT_BATCH_INSTRUCTIONS,
  DEFAULT_SPEECH_MODEL,
  SpeechModelIdSchema,
  ModelDefaultsSchema,
  ModelLoadoutsSchema,
  EFFORT_LEVELS,
  type AgentMode,
  type ModelDefaults,
  type ModelLoadouts,
  type DaemonConfigView,
  type DaemonConfigPatch,
} from '@lucidity/shared';
import {
  DELIVERY_CHANNELS,
  isDeliveryChannel,
  type DeliveryChannel,
} from './delivery/index.js';

export { EFFORT_LEVELS };
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const CONFIG_DIR = join(homedir(), '.lucidity');
export const CONFIG_PATH = join(CONFIG_DIR, 'config.json');
export const RUNS_DIR = join(CONFIG_DIR, 'runs');
export const LOGS_DIR = join(CONFIG_DIR, 'logs');
/** Durable per-turn write-ahead logs (one `<requestId>.jsonl` per turn) so a dropped
 *  reply can be pulled back by the phone. Pruned after 24h. */
export const TURNS_DIR = join(CONFIG_DIR, 'turns');
/** Connection incident bundles (#314): the phone's per-message ledger joined to the turn
 *  log, one `<ISO-ts>.json` per incident. Read by Claude Code (see CLAUDE.md "Connection
 *  Diagnostics & Incidents") and surfaced at session start by `.claude/hooks/incident-digest.sh`. */
export const INCIDENTS_DIR = join(CONFIG_DIR, 'incidents');
/** Voice diagnostic bundles: a per-utterance capture of the Kokoro TTS pipeline (raw → speakable →
 *  chunks → per-chunk synth) plus the synthesized audio, one `<ISO-ts>.json` + `.wav` per capture.
 *  Read by Claude Code (see CLAUDE.md "Voice Diagnostics") and surfaced at session start by
 *  `.claude/hooks/voice-diag-digest.sh`. Written only on a deliberate "Speak & Diagnose" tap. */
export const VOICE_DIAG_DIR = join(CONFIG_DIR, 'voice-diag');

/** An allowlisted repo Lucid may code in (M7). The phone sends the `id`, never a path. */
export interface RepoEntry {
  /** Remote base for new workers, e.g. origin/main; defaults to origin's HEAD. */
  baseRef?: string;
  /** Short name the phone selects, e.g. `"lucidity"`. */
  id: string;
  /** Absolute path to the repo on this machine. `~` expands. */
  path: string;
}

/**
 * The capability dial for Lucid's chat/ask tools (GitHub #98). Every group is OFF
 * by default — the user opts in per group. `tasks`/`memory` act on the user's own
 * data + local memory (reversible, no machine access). `connected` (Gmail/Drive/
 * Calendar) is reserved for a later patch. The machine/coding tier is governed
 * separately by `repos`/`repoRoots`, not by this dial.
 */
export interface Capabilities {
  /** Full Lucidity MCP: read/create/update/complete/delete tasks, projects,
   *  milestones, comments, and notes (the user's own data, via their API key). */
  tasks: boolean;
  /** Read and update Lucid's own long-term memory (vault `MEMORY.md`). */
  memory: boolean;
  /** Reserved for the Connected tier (Gmail/Drive/Calendar). Not honored yet. */
  connected: boolean;
  /** Manage this computer’s saved jobs from Lucid chat. Always on: a stored value is ignored. */
  automations: boolean;
}

export interface DaemonConfig {
  /** Cumulative time with an automatic turn executing in one linked exchange. */
  agentExchangeBudgetMs?: number;
  /** Idle provider process budgets, read at daemon startup. */
  sessionRetention?: Partial<Record<'claude' | 'codex', SessionRetention>>;
  /** Local recording transcription, independent of the chat/code providers. */
  sttModel?: string;
  /** Master switch for proactive jobs. Existing installations retain their behavior. */
  scheduledWork?: boolean;
  chatProvider?: 'claude' | 'codex';
  codeProvider?: 'claude' | 'codex';
  /** Compatibility field for older clients. Provider fallback is now automatic. */
  backgroundFallback?: boolean;
  /** Lucidity API key, `luc_…`. */
  apiKey: string;
  /** API base URL. Default: `http://localhost:3001`. */
  apiUrl: string;
  /** Friendly machine name shown in the phone's presence UI (e.g. "Mac Mini").
   *  Default: the OS hostname. */
  machineName: string;
  /** Daily briefing time, 24h `HH:MM`. Default: `08:00`. */
  briefingTime: string;
  /** Chat/voice model ID, or `default` to use the provider's current default. */
  chatModel: string;
  /** Chat/voice effort, or `auto` to omit the provider override. */
  chatEffort: EffortLevel;
  /** Coding/batch model ID, or `default` to use the provider's current default. */
  codeModel: string;
  /** Coding/batch effort, or `auto` to omit the provider override. */
  codeEffort: EffortLevel;
  /** Per-provider default model and effort. Unset parts use the latest Sonnet (Claude) or Sol (Codex) at high effort. */
  modelDefaults?: ModelDefaults;
  modelLoadouts?: ModelLoadouts;
  /** Optional IANA timezone for scheduling (e.g. `Asia/Kolkata`). Default: system tz. */
  timezone?: string;
  /** Optional long-lived token from `claude setup-token` for headless hosts. */
  oauthToken?: string;
  /** User-facing delivery channel. Default: `macos` on darwin, else `stdout`. */
  delivery: DeliveryChannel;
  /** Vault dir for Lucid's memory files. Default: `~/.lucidity/vault`. `~` expands. */
  vaultPath: string;
  /** Dir for the user's markdown notes vault, distinct from `vaultPath`. `~` expands. Optional. */
  notesPath?: string;
  /** Whether Lucid updates MEMORY.md after each briefing (a 2nd model call). Default: true. */
  reflect: boolean;
  /** Loopback port for the interactive chat server. Default: 4849. */
  chatPort: number;
  /** Whether to run the weekly review. Default: true. */
  weeklyReview: boolean;
  /** Weekly-review day of week (0=Sun..6=Sat). Default: Sunday. */
  weeklyReviewDay: number;
  /** Weekly-review time, 24h `HH:MM`. Default: `18:00`. */
  weeklyReviewTime: string;
  /** Explicit repo allowlist (M7). Usually empty now — prefer `repoRoots`. */
  repos: RepoEntry[];
  /** Trusted parent dirs; git repos under them are discovered live for the picker
   *  (#78). `~` expands. A repo appears just by being cloned into one. */
  repoRoots: string[];
  /** Where phone-initiated clones land (#78). `~` expands. Defaults to the first
   *  `repoRoots` entry. Unset with no roots → phone cloning is disabled. */
  workspaceRoot?: string;
  /** Whether the phone may run a coding turn directly in a repo's checkout, on its
   *  live branch, instead of an isolated worktree (#121). Default: true. Set false
   *  on a machine where Lucid must never touch a working checkout — the option then
   *  disappears from the phone's picker rather than merely defaulting off. */
  allowInPlace: boolean;
  /** Whether adding or cloning a repository creates its `.lucidity` folder (a README, excluded
   *  from git on this computer). Default: true. A file-only setting: set false to leave
   *  repositories exactly as they were. */
  lucidityFolder?: boolean;
  /** Chat/ask tool dial (GitHub #98). All groups off by default; user opts in. */
  capabilities: Capabilities;
  /** How much of the machine Lucid's interactive chat may touch (task #330 "Puny God").
   *  `off` (default) = the caged talking head. `auto` = real Bash + file edits under
   *  Claude Code's auto permission mode (destructive commands still blocked), scoped to
   *  `shellCwd`. `danger` = bypass-permissions ("God mode") — config-only, opt-in.
   *  Only the interactive chat honours this; the cron jobs stay tool-less. Restart-wired. */
  agentMode: AgentMode;
  /** The owner's batch mode wording. Unset uses `DEFAULT_BATCH_INSTRUCTIONS`. */
  batchInstructions?: string;
  /** Working directory Puny God's shell/edits run in. `~` expands. Default `~/Projects`.
   *  Config-only for now (not phone-editable) so it can be re-pointed without a UI change. */
  shellCwd: string;
}

/** A new user reaches this from `lucidity --deliver stdout` before setup finished. */
export function missingConfigMessage(configPath: string = CONFIG_PATH): string {
  const pending = existsSync(join(dirname(configPath), 'setup-pending.json'));
  return [
    pending
      ? 'This computer started connecting to Lucidity but setup did not finish.'
      : 'This computer is not connected to Lucidity yet.',
    'Run `lucidity setup` to connect it. If you use Lucidity Build, open the app and choose Set up this computer instead.',
    `(No settings file at ${configPath}.)`,
  ].join('\n');
}

function fail(message: string): never {
  throw new Error(message);
}

function isValidTime(value: string): boolean {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

/**
 * Loads and validates `~/.lucidity/config.json`. Throws a clear, secret-free
 * error if the file is missing/invalid. Warns (stderr) if the file is readable
 * by group/other. Never logs the API key.
 */
export function loadConfig(configPath: string = CONFIG_PATH): DaemonConfig {
  if (!existsSync(configPath)) {
    fail(missingConfigMessage(configPath));
  }

  // Warn on loose permissions (POSIX only).
  if (process.platform !== 'win32') {
    try {
      const mode = statSync(configPath).mode & 0o777;
      if (mode & 0o077) {
        console.error(
          `[config] warning: ${CONFIG_PATH} is group/other-accessible (mode ${mode.toString(8)}). ` +
            `Run: chmod 600 ${CONFIG_PATH}`,
        );
      }
    } catch {
      // stat failure is non-fatal; continue.
    }
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err) {
    fail(
      `Could not parse ${CONFIG_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (typeof raw !== 'object' || raw === null) {
    fail(`${CONFIG_PATH} must contain a JSON object.`);
  }
  const obj = raw as Record<string, unknown>;

  const apiKey = obj['apiKey'];
  if (typeof apiKey !== 'string' || !apiKey.startsWith('luc_')) {
    fail(`${CONFIG_PATH}: "apiKey" is required and must start with "luc_".`);
  }

  const apiUrl =
    typeof obj['apiUrl'] === 'string' && obj['apiUrl']
      ? obj['apiUrl']
      : 'http://localhost:3001';

  const machineName =
    typeof obj['machineName'] === 'string' && obj['machineName'].trim()
      ? obj['machineName'].trim()
      : hostname();

  const briefingTime =
    typeof obj['briefingTime'] === 'string' && obj['briefingTime']
      ? obj['briefingTime']
      : '08:00';
  if (!isValidTime(briefingTime)) {
    fail(
      `${CONFIG_PATH}: "briefingTime" must be 24h "HH:MM" (got "${briefingTime}").`,
    );
  }

  // Two role-scoped model/effort pairs. Legacy single-model configs (`model`/`effort`
  // at top level) migrate into the CODE pair — that's where the old default lived and
  // what a user had deliberately picked for real work. Unset pairs defer to the provider. A `str` helper
  // reads a non-empty string field, falling back through a legacy key then a default.
  const str = (
    key: string,
    legacy: string | undefined,
    fallback: string,
  ): string =>
    typeof obj[key] === 'string' && (obj[key] as string)
      ? (obj[key] as string)
      : (legacy ?? fallback);
  const legacyModel =
    typeof obj['model'] === 'string' && obj['model']
      ? (obj['model'] as string)
      : undefined;

  const provider = (key: string): 'claude' | 'codex' => {
    const value = obj[key] ?? 'claude';
    if (value !== 'claude' && value !== 'codex')
      throw new Error(`${key} must be claude or codex.`);
    return value;
  };
  const chatProvider = provider('chatProvider');
  const codeProvider = provider('codeProvider');
  const chatModel = str('chatModel', undefined, 'default');
  const codeModel = str(
    'codeModel',
    codeProvider === 'claude' ? legacyModel : undefined,
    'default',
  );

  const legacyEffort = parseEffort(obj['effort'], 'effort');
  const chatEffort = parseEffort(obj['chatEffort'], 'chatEffort') ?? 'auto';
  const codeEffort =
    parseEffort(obj['codeEffort'], 'codeEffort') ?? legacyEffort ?? 'auto';
  validateProviderEfforts({
    chatProvider,
    codeProvider,
    chatEffort,
    codeEffort,
  });

  const timezone =
    typeof obj['timezone'] === 'string' && obj['timezone']
      ? obj['timezone']
      : undefined;
  const oauthToken =
    typeof obj['oauthToken'] === 'string' && obj['oauthToken']
      ? obj['oauthToken']
      : undefined;

  const deliveryRaw = obj['delivery'];
  let delivery: DeliveryChannel;
  if (deliveryRaw === undefined) {
    delivery = process.platform === 'darwin' ? 'macos' : 'stdout';
  } else if (isDeliveryChannel(deliveryRaw)) {
    delivery = deliveryRaw;
  } else {
    fail(
      `${CONFIG_PATH}: "delivery" must be one of: ${DELIVERY_CHANNELS.join(', ')}.`,
    );
  }

  const vaultRaw =
    typeof obj['vaultPath'] === 'string' && obj['vaultPath']
      ? obj['vaultPath']
      : undefined;
  const vaultPath = vaultRaw ? expandHome(vaultRaw) : join(CONFIG_DIR, 'vault');

  const notesRaw =
    typeof obj['notesPath'] === 'string' && obj['notesPath']
      ? obj['notesPath']
      : undefined;
  const notesPath = notesRaw ? expandHome(notesRaw) : undefined;

  const reflect = obj['reflect'] === undefined ? true : obj['reflect'] === true;

  const portRaw = obj['chatPort'];
  const chatPort =
    typeof portRaw === 'number' &&
    Number.isInteger(portRaw) &&
    portRaw > 0 &&
    portRaw < 65536
      ? portRaw
      : 4849;

  const weeklyReview =
    obj['weeklyReview'] === undefined ? true : obj['weeklyReview'] === true;
  const weeklyReviewDay = parseDay(obj['weeklyReviewDay']);
  const weeklyReviewTime =
    typeof obj['weeklyReviewTime'] === 'string' && obj['weeklyReviewTime']
      ? obj['weeklyReviewTime']
      : '18:00';
  if (!isValidTime(weeklyReviewTime)) {
    fail(
      `${CONFIG_PATH}: "weeklyReviewTime" must be 24h "HH:MM" (got "${weeklyReviewTime}").`,
    );
  }

  const repos = parseRepos(obj['repos'], configPath);
  const repoRoots = parseRoots(obj['repoRoots'], configPath);
  const workspaceRaw =
    typeof obj['workspaceRoot'] === 'string' && obj['workspaceRoot']
      ? obj['workspaceRoot']
      : undefined;
  const workspaceRoot = workspaceRaw ? expandHome(workspaceRaw) : repoRoots[0];
  const allowInPlace =
    obj['allowInPlace'] === undefined ? true : obj['allowInPlace'] === true;

  const capabilities = parseCapabilities(obj['capabilities'], configPath);
  const agentMode = parseAgentMode(obj['agentMode'], configPath);
  const shellRaw =
    typeof obj['shellCwd'] === 'string' && obj['shellCwd'].trim()
      ? obj['shellCwd'].trim()
      : undefined;
  const shellCwd = shellRaw
    ? expandHome(shellRaw)
    : join(homedir(), 'Projects');

  const sttModel = SpeechModelIdSchema.safeParse(
    obj['sttModel'] ?? DEFAULT_SPEECH_MODEL,
  );
  if (!sttModel.success)
    fail(`${configPath}: "sttModel" must be a speech model ID.`);

  const agentExchangeBudgetMs = obj['agentExchangeBudgetMs'];
  if (agentExchangeBudgetMs !== undefined && (typeof agentExchangeBudgetMs !== 'number' ||
      !Number.isInteger(agentExchangeBudgetMs) || agentExchangeBudgetMs < 1 || agentExchangeBudgetMs > 86_400_000))
    fail(`${configPath}: "agentExchangeBudgetMs" must be an integer from 1 to 86400000 milliseconds.`);
  return {
    agentExchangeBudgetMs: agentExchangeBudgetMs as number | undefined,
    sessionRetention: parseSessionRetention(obj['sessionRetention']),
    sttModel: sttModel.data,
    apiKey,
    apiUrl,
    machineName,
    scheduledWork: obj['scheduledWork'] !== false,
    briefingTime,
    chatProvider,
    codeProvider,
    backgroundFallback: true,
    chatModel,
    chatEffort,
    codeModel,
    codeEffort,
    modelDefaults: parseModelDefaults(obj['modelDefaults']),
    modelLoadouts: obj['modelLoadouts'] === undefined ? undefined : ModelLoadoutsSchema.parse(obj['modelLoadouts']),
    timezone,
    oauthToken,
    delivery,
    vaultPath,
    notesPath,
    reflect,
    chatPort,
    weeklyReview,
    weeklyReviewDay,
    weeklyReviewTime,
    repos,
    repoRoots,
    workspaceRoot,
    allowInPlace,
    lucidityFolder: obj['lucidityFolder'] !== false,
    capabilities,
    agentMode,
    shellCwd,
    ...(typeof obj['batchInstructions'] === 'string' && obj['batchInstructions'].trim()
      ? { batchInstructions: obj['batchInstructions'].trim().slice(0, BATCH_INSTRUCTIONS_MAX) } : {}),
  };
}

/** The editable, non-secret keys `writeConfigPatch` will persist. Anything else in a
 *  patch (secrets, paths, repo allowlist) is ignored — the wire schema already excludes
 *  them, this is the authoritative second gate. `capabilities` is merged separately. */
const EDITABLE_KEYS = [
  'sttModel',
  'chatProvider',
  'codeProvider',
  'backgroundFallback',
  'chatModel',
  'chatEffort',
  'codeModel',
  'codeEffort',
  'modelDefaults',
  'modelLoadouts',
  'reflect',
  'allowInPlace',
  'briefingTime',
  'weeklyReview',
  'weeklyReviewDay',
  'weeklyReviewTime',
  'delivery',
  'machineName',
  'timezone',
  'agentMode',
  'batchInstructions',
] as const;

/**
 * The daemon's config as shown to the phone (Daemon Settings): every displayable field,
 * with secrets redacted — `apiKey`/`oauthToken` never leave the machine (only a
 * `hasOauthToken` presence bit does).
 */
export function configView(config: DaemonConfig): DaemonConfigView {
  const modelLoadouts = effectiveModelLoadouts(config);
  return {
    sttModel: config.sttModel ?? DEFAULT_SPEECH_MODEL,
    backgroundFallback: true,
    ...legacyModelFields(modelLoadouts),
    modelDefaults: config.modelDefaults ?? {},
    modelLoadouts,
    reflect: config.reflect,
    allowInPlace: config.allowInPlace,
    briefingTime: config.briefingTime,
    weeklyReview: config.weeklyReview,
    weeklyReviewDay: config.weeklyReviewDay,
    weeklyReviewTime: config.weeklyReviewTime,
    delivery: config.delivery,
    machineName: config.machineName,
    timezone: config.timezone ?? null,
    capabilities: config.capabilities,
    agentMode: config.agentMode,
    batchInstructions: config.batchInstructions ?? DEFAULT_BATCH_INSTRUCTIONS,
    apiUrl: config.apiUrl,
    chatPort: config.chatPort,
    shellCwd: config.shellCwd,
    vaultPath: config.vaultPath,
    notesPath: config.notesPath ?? null,
    workspaceRoot: config.workspaceRoot ?? null,
    repos: config.repos.map((r) => ({ id: r.id, path: r.path })),
    repoRoots: config.repoRoots,
    hasOauthToken: Boolean(config.oauthToken),
  };
}

/**
 * Persist a sparse config patch to `~/.lucidity/config.json` (Daemon Settings write).
 * Re-reads the raw JSON and merges only the editable keys, so untouched keys — secrets,
 * repo allowlist, paths — are preserved verbatim. `capabilities` is a shallow merge so a
 * partial `{ tasks }` patch doesn't drop `memory`/`connected`. Restores `chmod 600`.
 *
 * The patch is already schema-validated on the wire (`DaemonConfigPatchSchema`); this
 * trusts that shape and re-validates only implicitly by writing known keys.
 */
export function writeConfigPatch(
  configPath: string,
  patch: DaemonConfigPatch,
): void {
  let raw: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    raw =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
  } catch (err) {
    fail(
      `Could not read ${configPath} to update it: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const p = patch as Record<string, unknown>;
  for (const key of EDITABLE_KEYS) {
    if (p[key] !== undefined) raw[key] = p[key];
  }
  // The default stays unsaved, so a later default reaches people who never reworded it.
  if (patch.batchInstructions === DEFAULT_BATCH_INSTRUCTIONS) delete raw['batchInstructions'];
  raw['backgroundFallback'] = true;
  if (patch.capabilities) {
    const cur =
      typeof raw['capabilities'] === 'object' && raw['capabilities'] !== null
        ? (raw['capabilities'] as Record<string, unknown>)
        : {};
    const { automations: _ignored, ...editable } = patch.capabilities;
    raw['capabilities'] = { ...cur, ...editable };
  }

  writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, {
    mode: 0o600,
  });
  // writeFileSync's mode only applies on create; force 0600 on an existing file too.
  try {
    if (process.platform !== 'win32') chmodSync(configPath, 0o600);
  } catch {
    // non-fatal; the loose-permission warning on next load will catch it.
  }
}

/**
 * Rewrite `config.json` in the new two-model schema when it's still on the old one, so an
 * upgraded install self-heals without the user hand-editing anything. `loadConfig` already
 * migrates the legacy single `model`/`effort` into the pairs *in memory* on every boot; this
 * persists that same result to disk once (dropping the legacy keys), so the file the user
 * looks at matches what the daemon actually runs and the migration doesn't silently re-run
 * forever. Reuses the already-resolved `config`, so there's no second copy of the defaults.
 *
 * A no-op when the file already carries the four keys with the running values and no legacy
 * keys — so it writes at most once per upgrade. Best-effort: any read/parse failure leaves the
 * file untouched (the daemon still runs on the in-memory migration).
 */
export function persistNormalizedConfig(
  config: DaemonConfig,
  configPath: string = CONFIG_PATH,
): boolean {
  let raw: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return false;
    raw = parsed as Record<string, unknown>;
  } catch {
    return false;
  }

  const stale =
    raw['backgroundFallback'] !== true ||
    'model' in raw ||
    'effort' in raw ||
    raw['chatModel'] !== config.chatModel ||
    raw['chatEffort'] !== config.chatEffort ||
    raw['codeModel'] !== config.codeModel ||
    raw['codeEffort'] !== config.codeEffort;
  if (!stale) return false;

  raw['chatModel'] = config.chatModel;
  raw['backgroundFallback'] = true;
  raw['chatEffort'] = config.chatEffort;
  raw['codeModel'] = config.codeModel;
  raw['codeEffort'] = config.codeEffort;
  delete raw['model'];
  delete raw['effort'];

  writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    if (process.platform !== 'win32') chmodSync(configPath, 0o600);
  } catch {
    // non-fatal; the loose-permission warning on next load will catch it.
  }
  return true;
}

/**
 * Whether a patch changes any field the daemon only reads at startup (scheduler,
 * notifier, MCP capability dial) — meaning it needs a restart to take effect. Compares
 * against the CURRENT config, so re-saving the same value is not treated as a change.
 * Mirrors `DAEMON_RESTART_FIELDS` in `@lucidity/shared` (the phone's copy of this list).
 */
export function patchNeedsRestart(
  config: DaemonConfig,
  patch: DaemonConfigPatch,
): boolean {
  if (
    patch.briefingTime !== undefined &&
    patch.briefingTime !== config.briefingTime
  )
    return true;
  if (
    patch.weeklyReview !== undefined &&
    patch.weeklyReview !== config.weeklyReview
  )
    return true;
  if (
    patch.weeklyReviewDay !== undefined &&
    patch.weeklyReviewDay !== config.weeklyReviewDay
  )
    return true;
  if (
    patch.weeklyReviewTime !== undefined &&
    patch.weeklyReviewTime !== config.weeklyReviewTime
  )
    return true;
  if (patch.delivery !== undefined && patch.delivery !== config.delivery)
    return true;
  if (
    patch.machineName !== undefined &&
    patch.machineName !== config.machineName
  )
    return true;
  if (
    patch.timezone !== undefined &&
    patch.timezone !== (config.timezone ?? undefined)
  )
    return true;
  if (patch.capabilities) {
    const { tasks, memory } = patch.capabilities;
    if (tasks !== undefined && tasks !== config.capabilities.tasks) return true;
    if (memory !== undefined && memory !== config.capabilities.memory)
      return true;
  }
  if (patch.agentMode !== undefined && patch.agentMode !== config.agentMode)
    return true;
  return false;
}

/**
 * Apply a patch to the in-memory config object (mutates in place). The daemon's job
 * closures read `config.*` per run, so this makes the live fields (model/effort/reflect/
 * allowInPlace) take effect immediately; boot-wired fields are updated too so a
 * `configView` right after reflects the new values (they apply for real on restart).
 */
export function applyPatchInMemory(
  config: DaemonConfig,
  patch: DaemonConfigPatch,
): void {
  if (patch.sttModel !== undefined) config.sttModel = patch.sttModel;
  if (patch.chatProvider !== undefined)
    config.chatProvider = patch.chatProvider;
  if (patch.codeProvider !== undefined)
    config.codeProvider = patch.codeProvider;
  config.backgroundFallback = true;
  if (patch.chatModel !== undefined) config.chatModel = patch.chatModel;
  if (patch.chatEffort !== undefined) config.chatEffort = patch.chatEffort;
  if (patch.codeModel !== undefined) config.codeModel = patch.codeModel;
  if (patch.codeEffort !== undefined) config.codeEffort = patch.codeEffort;
  if (patch.modelDefaults !== undefined) config.modelDefaults = patch.modelDefaults;
  if (patch.modelLoadouts !== undefined) config.modelLoadouts = patch.modelLoadouts;
  if (patch.reflect !== undefined) config.reflect = patch.reflect;
  if (patch.allowInPlace !== undefined)
    config.allowInPlace = patch.allowInPlace;
  if (patch.briefingTime !== undefined)
    config.briefingTime = patch.briefingTime;
  if (patch.weeklyReview !== undefined)
    config.weeklyReview = patch.weeklyReview;
  if (patch.weeklyReviewDay !== undefined)
    config.weeklyReviewDay = patch.weeklyReviewDay;
  if (patch.weeklyReviewTime !== undefined)
    config.weeklyReviewTime = patch.weeklyReviewTime;
  if (patch.delivery !== undefined) config.delivery = patch.delivery;
  if (patch.machineName !== undefined) config.machineName = patch.machineName;
  if (patch.timezone !== undefined) config.timezone = patch.timezone;
  if (patch.capabilities) {
    if (patch.capabilities.tasks !== undefined)
      config.capabilities.tasks = patch.capabilities.tasks;
    if (patch.capabilities.memory !== undefined)
      config.capabilities.memory = patch.capabilities.memory;
  }
  if (patch.agentMode !== undefined) config.agentMode = patch.agentMode;
  if (patch.batchInstructions !== undefined)
    config.batchInstructions = patch.batchInstructions === DEFAULT_BATCH_INSTRUCTIONS ? undefined : patch.batchInstructions;
}

/** Parse an optional effort field to a validated {@link EffortLevel}, or `undefined` when
 *  absent. A present-but-invalid value fails loudly with the field name, so a typo in
 *  `chatEffort`/`codeEffort` is caught at load rather than silently falling back. */
export function parseEffort(
  value: unknown,
  field: string,
  configPath: string = CONFIG_PATH,
): EffortLevel | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    !EFFORT_LEVELS.includes(value as EffortLevel)
  ) {
    fail(
      `${configPath}: "${field}" must be one of: ${EFFORT_LEVELS.join(', ')}.`,
    );
  }
  return value as EffortLevel;
}

/** Provider changes are atomic with valid default model/effort pairs. */
export function normalizeProviderPatch(
  config: DaemonConfig,
  patch: DaemonConfigPatch,
): DaemonConfigPatch {
  const view = legacyModelFields(effectiveModelLoadouts(config));
  const next = { ...patch };
  for (const role of ['chat', 'code'] as const) {
    const provider = next[`${role}Provider`];
    if (provider && provider !== view[`${role}Provider`]) {
      next[`${role}Model`] ??= 'default';
      next[`${role}Effort`] ??= 'auto';
    }
  }
  const normalized = normalizeModelLoadoutPatch(config, next);
  validateProviderEfforts({ ...view, ...normalized });
  return normalized;
}

function validateProviderEfforts(
  config: Pick<
    DaemonConfig,
    'chatProvider' | 'codeProvider' | 'chatEffort' | 'codeEffort'
  >,
): void {
  for (const role of ['chat', 'code'] as const) {
    if (
      (config[`${role}Provider`] ?? 'claude') === 'claude' &&
      config[`${role}Effort`] === 'ultra'
    ) {
      throw new Error(`${role}Effort: ultra requires a supported Codex model.`);
    }
  }
}

/** Parse the optional `capabilities` dial (GitHub #98). Tasks and memory default OFF,
 *  the user opts in. Automations are always on, so a stored `automations` value is
 *  ignored. A present-but-non-object value is an error; unknown keys are ignored; each
 *  opt-in key is honored only when explicitly `true`. */
export function parseCapabilities(
  value: unknown,
  configPath: string = CONFIG_PATH,
): Capabilities {
  const off: Capabilities = { tasks: false, memory: false, connected: false, automations: true };
  if (value === undefined) return off;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${configPath}: "capabilities" must be an object of booleans.`);
  }
  const obj = value as Record<string, unknown>;
  return {
    tasks: obj['tasks'] === true,
    memory: obj['memory'] === true,
    connected: obj['connected'] === true,
    automations: true,
  };
}

/** Parse the optional `agentMode` (task #330 "Puny God"). Defaults `off`. A present value
 *  must be one of AGENT_MODES; anything else is a config error. */
export function parseAgentMode(
  value: unknown,
  configPath: string = CONFIG_PATH,
): AgentMode {
  if (value === undefined) return 'off';
  if (typeof value !== 'string' || !AGENT_MODES.includes(value as AgentMode)) {
    fail(
      `${configPath}: "agentMode" must be one of: ${AGENT_MODES.join(', ')}.`,
    );
  }
  return value as AgentMode;
}

/** The executor-level shell wiring Puny God grants the interactive chat, or `undefined`
 *  when it's off (the caged default). `auto` → Claude Code auto permission mode;
 *  `danger` → bypass-permissions ("God mode"). A missing `shellCwd` disables it with a
 *  loud warning rather than failing every chat turn. The unattended cron jobs never call
 *  this, so they stay tool-less by construction. */
export interface ChatAgentWiring {
  permissionMode: 'auto' | 'bypassPermissions';
  cwd: string;
}
export function chatAgentFromConfig(
  config: DaemonConfig,
): ChatAgentWiring | undefined {
  if (config.agentMode === 'off') return undefined;
  if (!existsSync(config.shellCwd)) {
    console.error(
      `[config] agentMode="${config.agentMode}" but shellCwd "${config.shellCwd}" ` +
        `doesn't exist — leaving chat tool-less. Create it or set "shellCwd" in ${CONFIG_PATH}.`,
    );
    return undefined;
  }
  return {
    permissionMode:
      config.agentMode === 'danger' ? 'bypassPermissions' : 'auto',
    cwd: config.shellCwd,
  };
}

/** Parse the optional `repoRoots`: an array of trusted parent dirs, `~`-expanded. */
export function parseRoots(
  value: unknown,
  configPath: string = CONFIG_PATH,
): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    fail(`${configPath}: "repoRoots" must be an array of directory paths.`);
  return value.map((raw, i) => {
    if (typeof raw !== 'string' || !raw.trim())
      fail(`${configPath}: repoRoots[${i}] must be a non-empty string.`);
    return expandHome(raw);
  });
}

/** Parse the optional `repos` allowlist: an array of `{ id, path }`, paths `~`-expanded. */
export function parseRepos(
  value: unknown,
  configPath: string = CONFIG_PATH,
): RepoEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    fail(`${configPath}: "repos" must be an array of { id, path }.`);
  const seen = new Set<string>();
  return value.map((raw, i) => {
    if (typeof raw !== 'object' || raw === null)
      fail(`${configPath}: repos[${i}] must be an object with id + path.`);
    const entry = raw as Record<string, unknown>;
    const id = entry['id'];
    const path = entry['path'];
    if (typeof id !== 'string' || !id.trim())
      fail(`${configPath}: repos[${i}].id must be a non-empty string.`);
    if (typeof path !== 'string' || !path.trim())
      fail(`${configPath}: repos[${i}].path must be a non-empty string.`);
    if (seen.has(id)) fail(`${configPath}: duplicate repo id "${id}".`);
    seen.add(id);
    return { id, path: expandHome(path) };
  });
}

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Accepts 0-6 or sun..sat (case-insensitive); defaults to Sunday (0). */
function parseDay(value: unknown): number {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 6
  )
    return value;
  if (typeof value === 'string') {
    const idx = DAY_NAMES.indexOf(value.trim().toLowerCase().slice(0, 3));
    if (idx >= 0) return idx;
  }
  return 0;
}

/** Keep malformed process budgets from silently disabling or expanding retention. */
function parseSessionRetention(value: unknown): DaemonConfig['sessionRetention'] {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('sessionRetention must be an object keyed by claude or codex.');
  const result: NonNullable<DaemonConfig['sessionRetention']> = {};
  for (const [provider, raw] of Object.entries(value)) {
    if (provider !== 'claude' && provider !== 'codex')
      throw new Error('sessionRetention supports only claude and codex.');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).some((key) => key !== 'maxIdleSessions' && key !== 'idleTtlMs'))
      throw new Error(`sessionRetention.${provider} must contain maxIdleSessions and/or idleTtlMs.`);
    for (const key of ['maxIdleSessions', 'idleTtlMs']) {
      if (key in raw && typeof (raw as Record<string, unknown>)[key] !== 'number')
        throw new Error(`sessionRetention.${provider}.${key} must be a number.`);
    }
    try { result[provider] = resolveSessionRetention(raw as SessionRetention); }
    catch (error) { throw new Error(`sessionRetention.${provider}: ${(error as Error).message}`); }
  }
  return result;
}

/** Saved per-provider defaults. Anything malformed is dropped rather than blocking the daemon at start. */
function parseModelDefaults(value: unknown): ModelDefaults | undefined {
  const parsed = ModelDefaultsSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
