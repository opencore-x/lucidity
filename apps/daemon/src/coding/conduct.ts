import type { AgentExecutor } from '@lucidity/runtime';
import type { FleetPlan, HarnessImage, WorkerStatus } from '@lucidity/shared';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { isAbortError } from '../streamDeadline.js';
import { buildConductPlanPrompt, parseFleetPlan } from './fleetPlan.js';
import { createFleetTasks, syncWorkerStatus } from './fleetTasks.js';
import { runCodeTurn, type CodeTurnRequest, type RunCodeTurnDeps } from './runCodeTurn.js';

/** Compatibility handler for older phones. Workers persist after every turn. */

export interface ConductTurnRequest {
  id: string;
  repoId: string;
  phase: 'plan' | 'run' | 'setup' | 'integrate';
  prompt: string;
  images?: HarnessImage[];
  plan?: FleetPlan;
  resume?: string;
  /** Skip the dogfood task graph (quick incremental spawn — the fleet UI tracks it anyway). */
  ephemeral?: boolean;
}

type Api = { request<T>(endpoint: string, options?: RequestInit): Promise<T> };

export interface RunConductTurnDeps {
  repos: RepoEntry[];
  executor: AgentExecutor;
  onWorkerApproval?: (requestId: string, approval: import('@lucidity/runtime').ExecutorApproval) => Promise<boolean>;
  onEnd?: (requestId: string) => void;
  send: (obj: unknown) => void;
  signal?: AbortSignal;
  model?: string;
  effort?: string;
  /** Task API for the dogfood (goal + subtasks). Absent → tasks are skipped, fleet still runs. */
  api?: Api;
  /** Project the fleet's tasks land in. Absent → the Inbox (projectId null). */
  projectId?: string | null;
  /** Default parallel-worker cap when the plan doesn't set one (quota guard). */
  maxParallel?: number;
  /** Worktree base override (tests point it at a temp dir). */
  baseDir?: string;
  /** Seam: run one worker's coding turn. Defaults to {@link runCodeTurn}. */
  runWorker?: (req: CodeTurnRequest, deps: RunCodeTurnDeps) => Promise<void>;

}

const DEFAULT_MAX_PARALLEL = 2;

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Count +/- lines and files in a unified diff, for a worker card's "+N −M". */
export function diffStat(diff: string): { added: number; removed: number; files: number } {
  let added = 0;
  let removed = 0;
  let files = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('diff --git')) files++;
    else if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) removed++;
  }
  return { added, removed, files };
}

/** Run `fn` over `items` with at most `cap` in flight. */
async function runWithCap<T>(
  items: T[],
  cap: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const lanes = Array.from(
    { length: Math.max(1, Math.min(cap, items.length || 1)) },
    async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        await fn(item);
      }
    },
  );
  await Promise.all(lanes);
}

export async function runConductTurn(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
): Promise<void> {
  const repo = resolveRepo(req.repoId, deps.repos);
  if (!repo) {
    deps.send({
      type: 'error',
      requestId: req.id,
      message: `Repo "${req.repoId}" isn't on this daemon's allowlist.`,
    });
    return;
  }
  if (!deps.executor.runStream) {
    deps.send({
      type: 'error',
      requestId: req.id,
      message: 'The conductor needs a streaming executor.',
    });
    return;
  }

  if (req.phase === 'plan') return planPhase(req, deps, repo.root);
  if (req.phase === 'setup') return setupPhase(req, deps);
  if (req.phase === 'integrate') {
    deps.send({ type: 'error', requestId: req.id, message: 'Open a worker chat and ask to create or merge its PR. Workers are kept until archived.' });
    return;
  }
  return runPhase(req, deps);
}

/**
 * Design-first flow: materialize an approved plan WITHOUT writing any code. Create the task graph
 * (worker = subtask) and announce each worker as `queued`, then finish. The phone drives each
 * worker from here with `code` turns carrying its `workerId` (a conversation, in the worker's own
 * `fleet/<repo>/<workerId>` worktree), and merges with a later `integrate`. The counterpart to
 * `run`, which instead codes everything itself.
 */
async function setupPhase(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
): Promise<void> {
  const plan = req.plan;
  if (!plan) {
    deps.send({ type: 'error', requestId: req.id, message: 'Setup needs an approved plan.' });
    return;
  }
  let parentTaskId: string | undefined;
  if (deps.api) {
    try {
      ({ parentTaskId } = await createFleetTasks(deps.api, plan, { projectId: deps.projectId }));
    } catch (err) {
      console.error(`[conduct] couldn't create the fleet task graph: ${msg(err)}`);
    }
  }
  deps.send({
    type: 'fleet_plan',
    requestId: req.id,
    plan: { ...plan, ...(parentTaskId ? { parentTaskId } : {}) },
  });
  for (const w of plan.workers) {
    deps.send({ type: 'worker_status', requestId: req.id, workerId: w.workerId, status: 'queued' });
    if (deps.api) void syncWorkerStatus(deps.api, w.workerId, 'queued');
  }
  deps.send({
    type: 'done',
    requestId: req.id,
    text: `Fleet set up: ${plan.workers.length} worker${plan.workers.length === 1 ? '' : 's'} ready to brief.`,
  });
}

/** Read-only lead turn → a FleetPlan, streamed back as a fleet_plan event. Creates nothing. */
async function planPhase(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
  repoRoot: string,
): Promise<void> {
  let text = '';
  let sessionId: string | undefined;
  try {
    for await (const ev of deps.executor.runStream!({
      requestId: req.id,
      userPrompt: buildConductPlanPrompt(req.prompt),
      cwd: repoRoot,
      // Auto mode lets the lead READ the repo (ls/grep/cat) to inform the split; a mutating
      // tool has no approver here, so the prompt tells it to plan only, never edit.
      // Read-only: the lead may ls/grep/cat the repo to inform the split but must never edit
      // the user's live checkout. `plan` mode blocks every mutating tool, so even an off-script
      // or prompt-injected planning turn can't touch the working tree.
      permissionMode: 'plan',
      model: deps.model,
      effort: deps.effort,
      resume: req.resume,
      signal: deps.signal,
    })) {
      if (ev.type === 'session') {
        deps.send({ type: 'session', requestId: req.id, sessionId: ev.sessionId });
      } else if (ev.type === 'delta') {
        text += ev.text;
        deps.send({ type: 'delta', requestId: req.id, text: ev.text });
      } else if (ev.type === 'tool_call') {
        deps.send({ type: 'tool_call', requestId: req.id, name: ev.name, phase: ev.phase });
      } else if (ev.type === 'done') {
        sessionId = ev.sessionId;
      }
    }
  } catch (err) {
    if (isAbortError(err)) return;
    deps.send({ type: 'error', requestId: req.id, message: msg(err) });
    return;
  }

  let plan: FleetPlan;
  try {
    plan = parseFleetPlan(text, { goal: req.prompt });
  } catch (err) {
    deps.send({
      type: 'error',
      requestId: req.id,
      message: `Couldn't turn that into a fan-out plan: ${msg(err)}`,
    });
    return;
  }

  deps.send({ type: 'fleet_plan', requestId: req.id, plan });
  deps.send({ type: 'done', requestId: req.id, text, sessionId });
}

/** Run legacy worker requests without publication or workspace cleanup. */
async function runPhase(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
): Promise<void> {
  const plan = req.plan;
  if (!plan) {
    deps.send({
      type: 'error',
      requestId: req.id,
      message: 'A run needs an approved plan.',
    });
    return;
  }

  const emitStatus = (
    workerId: string,
    status: WorkerStatus,
    extra?: { detail?: string; diffStat?: { added: number; removed: number; files: number } },
  ) =>
    deps.send({
      type: 'worker_status',
      requestId: req.id,
      workerId,
      status,
      ...(extra?.detail ? { detail: extra.detail } : {}),
      ...(extra?.diffStat ? { diffStat: extra.diffStat } : {}),
    });
  const sync = (workerId: string, status: WorkerStatus): Promise<void> =>
    deps.api && !req.ephemeral ? syncWorkerStatus(deps.api, workerId, status) : Promise.resolve();

  // Dogfood: the goal + one subtask per worker (worker = subtask). Skipped for ephemeral spawns so
  // quick incremental tasks don't spam the board. Best-effort; a fleet still runs if it can't write.
  let parentTaskId: string | undefined;
  if (deps.api && !req.ephemeral) {
    try {
      ({ parentTaskId } = await createFleetTasks(deps.api, plan, {
        projectId: deps.projectId,
      }));
    } catch (err) {
      console.error(`[conduct] couldn't create the fleet task graph: ${msg(err)}`);
    }
  }
  // Echo the plan with the parent id so the phone can link the Fleet board to the goal task.
  deps.send({
    type: 'fleet_plan',
    requestId: req.id,
    plan: { ...plan, ...(parentTaskId ? { parentTaskId } : {}) },
  });

  const runWorker = deps.runWorker ?? runCodeTurn;
  const cap = plan.maxParallel ?? deps.maxParallel ?? DEFAULT_MAX_PARALLEL;
  const diffStats = new Map<string, { added: number; removed: number; files: number }>();

  await runWithCap(plan.workers, cap, async (w) => {
    // A cancel mid-fleet drops the workers still queued behind the cap — we don't spin up new
    // worktrees for a run the user has already stopped.
    if (deps.signal?.aborted) return;
    emitStatus(w.workerId, 'working');
    await sync(w.workerId, 'working');

    // The worker's code frames already carry requestId === workerId (we set the turn id to it),
    // so we forward them verbatim — the phone routes them to the worker's lane through the
    // existing code-turn rendering. We only peek to capture the diff size and any error.
    let sawError = false;
    let wasCancelled = false;
    const workerSend = (obj: unknown) => {
      const o = obj as { type?: string; diff?: string };
      if (o?.type === 'code_result' && typeof o.diff === 'string') {
        diffStats.set(w.workerId, diffStat(o.diff));
      }
      if (o?.type === 'error') sawError = true;
      if (o?.type === 'cancelled') { wasCancelled = true; sawError = true; }
      deps.send(obj);
    };

    try {
      await runWorker(
        {
          id: w.workerId,
          repoId: req.repoId,
          workerId: w.workerId,
          prompt: w.brief,
        },
        {
          repos: deps.repos,
          executor: deps.executor,
          onApproval: deps.onWorkerApproval ? (approval) => deps.onWorkerApproval!(w.workerId, approval) : undefined,
          send: workerSend,
          signal: deps.signal,
          model: deps.model,
          effort: deps.effort,
          baseDir: deps.baseDir,
        },
      );
    } catch (err) {
      if (!isAbortError(err)) sawError = true;
    } finally { deps.onEnd?.(w.workerId); }

    if (sawError) {
      emitStatus(w.workerId, 'failed', wasCancelled ? { detail: 'Stopped' } : undefined);
      await sync(w.workerId, 'failed');
    } else {
      emitStatus(w.workerId, 'review', { diffStat: diffStats.get(w.workerId) });
      await sync(w.workerId, 'review');
    }
  });

  if (deps.signal?.aborted) return;
  deps.send({ type: 'fleet_done', requestId: req.id, delivered: 0, total: plan.workers.length });
  deps.send({ type: 'done', requestId: req.id, text: 'Workers are ready for follow-up in their chats.' });
}
