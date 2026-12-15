import type { Task, User, JournalEntry, ProjectPlanningContext, DayPlanningContext } from '@lucidity/shared';
import type {
  AgentExecutor,
  ExecutorImage,
  ExecutorStreamEvent,
} from '../executor/types.js';
import type { AttentionBoardEntry } from '../prompts/briefing.js';

/**
 * The callable harness seam (M6). It wraps the existing prompt builders so the
 * transports — the local daemon gateway (free) and the hosted server (Pro) —
 * invoke ONE surface and run identical prompts through the {@link AgentExecutor}.
 * No prompt logic lives here; this only assembles existing builders and executes.
 */

export interface AskInput {
  spoken?: boolean;
  projectPlan?: ProjectPlanningContext;
  dayPlan?: DayPlanningContext;
  requestId?: string;
  onApproval?: import('../executor/types.js').ExecutorRunInput['onApproval'];
  user: Pick<User, 'name'>;
  /** The one-shot question ("Ask Lucid"). */
  prompt: string;
  /** Optional photos attached to the question — sent to the model as vision inputs. */
  images?: ExecutorImage[];
  /** Durable facts, supplied in the bounded current-turn context when present. */
  memory?: string;
  /** Current bounded recall evidence, refreshed per turn without changing the session binding. */
  recall?: string;
  /** Bounded recent-notes digest from the vault. */
  notes?: string;
  /** Bounded digest of recent journal days — see BuildChatSystemPromptInput.journal. */
  journal?: string;
  /** Extra session context, e.g. a snapshot of today's tasks. */
  context?: string;
  model?: string;
  /** Reasoning-effort (`--effort`) for this turn. Falls back to the executor default. */
  effort?: string;
  /** Model and effort the conversation chose for its provider. Ignored by any other provider. */
  modelPreferences?: import('@lucidity/shared').WorkspaceModelPreferences;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Claude Code session id to --resume, for conversation continuity across turns. */
  resume?: string;
  /** Start a new session on this provider instead of the chat default. Ignored with `resume`. */
  provider?: import('../executor/types.js').AgentProvider;
}

export interface BriefingInput {
  /** Flagged-important tasks, independent of due date and hierarchy (#320). */
  flagged?: Task[];
  user: Pick<User, 'name' | 'email'>;
  /** Tasks due today or overdue (e.g. `GET /api/tasks/today`). */
  tasks: Task[];
  /** Reference "now" for the date header + overdue detection. */
  now?: Date;
  memory?: string;
  notes?: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** A buffered reply from a model-backed capability (ask/briefing). */
export interface HarnessReply {
  text: string;
  sessionId?: string;
  costUsd?: number;
}

export interface JournalQuery {
  /** Max entries (newest first). */
  limit?: number;
  /** ISO cursor echoed from a prior page's `nextBefore`. */
  before?: string;
}

export interface JournalResult {
  entries: JournalEntry[];
  nextBefore?: string;
}

/**
 * A transport-supplied source of Lucid's past runs. The runtime is stateless and
 * owns no storage, so journal reads delegate here: the daemon plugs in its run
 * log, the hosted server plugs in a DB. The harness just exposes a uniform read.
 */
export interface JournalSource {
  read(query: JournalQuery): Promise<JournalResult>;
}

/** The one surface both transports call. */
export interface LucidHarness {
  readonly strictResume?: boolean;
  ask(input: AskInput): Promise<HarnessReply>;
  askStream(input: AskInput): AsyncIterable<ExecutorStreamEvent>;
  briefing(input: BriefingInput): Promise<HarnessReply>;
  briefingStream(input: BriefingInput): AsyncIterable<ExecutorStreamEvent>;
  /**
   * Write just the phone's attention board (#320) — the same context a briefing reads, rendered
   * as the two sentences that go on the Dashboard card. Used when the phone pulls a fresh board;
   * the scheduled briefing gets its board out of its own turn instead, via `withBoard`.
   */
  attentionBoard(
    input: BriefingInput,
  ): Promise<{ boards: AttentionBoardEntry[]; costUsd?: number }>;
  /** Read the agent journal. Throws if no {@link JournalSource} was configured. */
  journal(query?: JournalQuery): Promise<JournalResult>;
}
