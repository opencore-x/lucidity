import type { AgentExecutor } from '@lucidity/runtime';
import type { FleetPlan, HarnessImage, WorkerStatus } from '@lucidity/shared';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { isAbortError } from '../streamDeadline.js';
import {
  currentBranch,
  removeWorktree,
  sessionBranch,
  sessionWorktreePath,
} from './worktree.js';
import { buildConductPlanPrompt, parseFleetPlan } from './fleetPlan.js';
import { createFleetTasks, syncWorkerStatus } from './fleetTasks.js';
import { integrateWorkers } from './fleetIntegrate.js';
import { openFleetPr, fleetPrSummary } from './openFleetPr.js';
import { runCodeTurn, type CodeTurnRequest, type RunCodeTurnDeps } from './runCodeTurn.js';

/**
 * The conductor: one Lucid "lead" that decomposes a goal, fans it out to isolated worker
 * worktrees, and integrates them back onto lucid/<repo> in order. Daemon-side authority — the
 * daemon owns every worker's resume handle and its lane; the phone is a thin client that sees
 * a plan, approves it, then watches the fleet.
 *
 * Two phases over one turn. `plan` runs a read-only lead turn to produce a FleetPlan (streamed
 * back as a fleet_plan event; nothing is created, so a discarded plan leaves no trace). `run`
 * takes the approved plan and: creates the task graph (worker = subtask), dispatches the workers
 * in parallel up to a cap (isolated worktrees make that safe), then integrates sequentially in
 * merge order — the one place overlap can bite. Each worker's own code frames stream under
 * `requestId === workerId`, so a worker reuses the entire existing code-turn pipeline; this
 * layer only adds the fleet-level events (plan, worker_status, conflict, done).
 */

export interface ConductTurnRequest {
  id: string;
  repoId: string;
  phase: 'plan' | 'run' | 'setup' | 'integrate';
  prompt: string;
  images?: HarnessImage[];
  plan?: FleetPlan;
  resume?: string;
}

type Api = { request<T>(endpoint: string, options?: RequestInit): Promise<T> };

export interface RunConductTurnDeps {
  repos: RepoEntry[];
  executor: AgentExecutor;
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
  /** Seam: integrate finished worker branches. Defaults to {@link integrateWorkers}. */
  integrate?: typeof integrateWorkers;
  /** Seam: open the fleet's single PR after integration. Defaults to {@link openFleetPr}. */
  openPr?: typeof openFleetPr;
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
  if (req.phase === 'integrate') return integratePhase(req, deps, repo.root);
  return runPhase(req, deps, repo.root);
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

/** Design-first flow: merge the plan's worker branches onto lucid/<repo> in order, on the user's
 *  "Merge fleet" tap. Same integration + cleanup as the tail of `run`, run on demand instead. */
async function integratePhase(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
  repoRoot: string,
): Promise<void> {
  const plan = req.plan;
  if (!plan) {
    deps.send({ type: 'error', requestId: req.id, message: 'Integrate needs the fleet plan.' });
    return;
  }
  const sync = (workerId: string, status: WorkerStatus): Promise<void> =>
    deps.api ? syncWorkerStatus(deps.api, workerId, status) : Promise.resolve();
  await integrateAndReport(req, deps, repoRoot, plan, sync);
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
      if (ev.type === 'delta') {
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

/** Execute an approved plan: create tasks, run workers, integrate, report. */
async function runPhase(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
  repoRoot: string,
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
    deps.api ? syncWorkerStatus(deps.api, workerId, status) : Promise.resolve();

  // Dogfood: the goal + one subtask per worker (worker = subtask). Best-effort; a fleet still
  // runs if the backlog can't be written.
  let parentTaskId: string | undefined;
  if (deps.api) {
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
  const failed = new Set<string>();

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
    const workerSend = (obj: unknown) => {
      const o = obj as { type?: string; diff?: string };
      if (o?.type === 'code_result' && typeof o.diff === 'string') {
        diffStats.set(w.workerId, diffStat(o.diff));
      }
      if (o?.type === 'error') sawError = true;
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
          send: workerSend,
          signal: deps.signal,
          model: deps.model,
          effort: deps.effort,
          baseDir: deps.baseDir,
        },
      );
    } catch (err) {
      if (!isAbortError(err)) sawError = true;
    }

    if (sawError) {
      failed.add(w.workerId);
      emitStatus(w.workerId, 'failed');
      await sync(w.workerId, 'failed');
    } else {
      emitStatus(w.workerId, 'review', { diffStat: diffStats.get(w.workerId) });
      await sync(w.workerId, 'review');
    }
  });

  // A cancel during the worker phase must stop here — never mutate git or the backlog for a
  // run the user halted. (Without this, integration would still reset lucid/<repo> and mark
  // every subtask completed.)
  if (deps.signal?.aborted) return;

  await integrateAndReport(req, deps, repoRoot, plan, sync, failed);
}

/**
 * Merge the plan's worker branches onto lucid/<repo> in order, reclaim the merged worktrees, and
 * report (`worker_status` merged/blocked, `fleet_conflict`, `fleet_done`, `done`). Shared by the
 * auto `run` (called with the run's `failed` set) and the on-demand `integrate` phase (no failures
 * to exclude — the user chose to merge). A failed/aborted worker's branch holds no commit, so
 * merging it is a silent "Already up to date" that would misreport it as merged — hence the filter.
 */
async function integrateAndReport(
  req: ConductTurnRequest,
  deps: RunConductTurnDeps,
  repoRoot: string,
  plan: FleetPlan,
  sync: (workerId: string, status: WorkerStatus) => Promise<void>,
  failed?: Set<string>,
): Promise<void> {
  const emitStatus = (workerId: string, status: WorkerStatus) =>
    deps.send({ type: 'worker_status', requestId: req.id, workerId, status });
  const integrate = deps.integrate ?? integrateWorkers;
  const toIntegrate = plan.workers.filter((w) => !failed?.has(w.workerId));
  const result = await integrate(
    repoRoot,
    req.repoId,
    toIntegrate.map((w) => ({ workerId: w.workerId, mergeOrder: w.mergeOrder })),
    {
      baseDir: deps.baseDir,
      onMerged: (workerId) => {
        emitStatus(workerId, 'merged');
        void sync(workerId, 'merged');
      },
      onConflict: (c) => {
        deps.send({
          type: 'fleet_conflict',
          requestId: req.id,
          workerId: c.workerId,
          paths: c.paths,
          message:
            c.paths.length > 0
              ? `Couldn't merge cleanly — ${c.paths.join(', ')} overlaps work already landed. Hand it back to the worker to resolve.`
              : `Couldn't merge cleanly. Hand it back to the worker to resolve.`,
        });
        emitStatus(c.workerId, 'blocked');
        void sync(c.workerId, 'blocked');
      },
    },
  );

  // Reclaim the merged workers' worktrees + branches — their work now lives on lucid/<repo>, so
  // the isolated copies are dead weight. Conflicted/failed lanes are LEFT in place so the user
  // can drill into them or hand them back. Best-effort; a stuck removal never fails the fleet.
  await Promise.all(
    result.merged.map((workerId) =>
      removeWorktree(
        repoRoot,
        {
          path: sessionWorktreePath(req.repoId, deps.baseDir, workerId),
          branch: sessionBranch(req.repoId, workerId),
          mode: 'worktree',
        },
        { keepBranch: false },
      ).catch(() => {}),
    ),
  );

  // Open ONE PR for the whole fan-out — the payoff of choreographing + integrating is a single
  // reviewable branch. Only when something actually landed (nothing merged = nothing to review),
  // and best-effort: a repo with no remote / no gh still reports a successful local integration.
  let pr: { url?: string; error?: string } = {};
  if (result.merged.length > 0) {
    const mergedTitles = result.merged
      .map((id) => plan.workers.find((w) => w.workerId === id)?.title)
      .filter((t): t is string => !!t);
    // Base = the branch lucid/<repo> forked from (repo HEAD), so the PR is just the fleet's work.
    const base = await currentBranch(repoRoot).then(
      (b) => (b && b !== 'HEAD' ? b : undefined),
      () => undefined,
    );
    const openPr = deps.openPr ?? openFleetPr;
    pr = await openPr(
      sessionWorktreePath(req.repoId, deps.baseDir),
      result.branch,
      fleetPrSummary(plan.goal, mergedTitles),
      base,
    ).catch((e) => ({ error: msg(e) }));
  }

  deps.send({
    type: 'fleet_done',
    requestId: req.id,
    branch: result.branch,
    merged: result.merged.length,
    total: plan.workers.length,
    ...(pr.url ? { prUrl: pr.url } : {}),
    ...(pr.error ? { prError: pr.error } : {}),
  });
  deps.send({
    type: 'done',
    requestId: req.id,
    text: `Fleet finished: ${result.merged.length} of ${plan.workers.length} merged onto ${result.branch}.${
      pr.url ? ` PR: ${pr.url}` : ''
    }`,
  });
}
