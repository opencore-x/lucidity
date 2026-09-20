import { Cron } from 'croner';
import { uuidv7 } from 'uuidv7';
import {
  AutomationCommandSchema,
  type AutomationCommand,
  type AutomationJob,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationSnapshot,
} from '@lucidity/shared';
import { AutomationStore } from './store.js';

export function nextOccurrence(
  schedule: AutomationSchedule,
  after: Date,
): string {
  const [hour, minute] = schedule.time.split(':');
  const expression =
    schedule.frequency === 'interval'
      ? `0 */${schedule.everyHours} * * *`
      : `${minute} ${hour} * * ${schedule.frequency === 'weekly' ? schedule.dayOfWeek : '*'}`;
  const cron = new Cron(expression, {
    timezone: schedule.timezone,
    paused: true,
  });
  try {
    const next = cron.nextRun(after);
    if (!next) throw new Error('This schedule has no next occurrence');
    return next.toISOString();
  } finally {
    cron.stop();
  }
}

export interface AutomationServiceDeps {
  store: AutomationStore;
  execute: (
    job: AutomationJob,
    run: AutomationRun,
    signal: AbortSignal,
  ) => Promise<Partial<AutomationRun>>;
  validateRepo: (id: string) => void;
  saveGuidance: (run: AutomationRun) => Promise<void>;
  connections: () => AutomationSnapshot['connections'];
  scheduledWork: () => boolean;
  now?: () => Date;
  changed?: () => void;
  logger?: (message: string) => void;
}

/** A single writer serializes admission; inference runs asynchronously and is always recorded. */
export class AutomationService {
  private readonly active = new Map<
    string,
    { runId: string; controller: AbortController; done: Promise<void> }
  >();
  private timer?: ReturnType<typeof setInterval>;
  private readonly now: () => Date;
  constructor(private readonly deps: AutomationServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    for (const run of deps.store.runs()) {
      if (run.status === 'running')
        this.finish(run, {
          status: 'interrupted',
          error:
            'The computer restarted before this run finished. Review any existing Figma output before retrying.',
        });
    }
  }
  registerBuiltin(
    id: string,
    name: string,
    schedule: AutomationSchedule,
    enabled = true,
  ) {
    const previous = this.deps.store.jobs().find((job) => job.id === id);
    const configSignature = JSON.stringify({ schedule, enabled });
    if (previous?.configSignature === configSignature) return;
    const now = this.now().toISOString();
    this.deps.store.saveJob({
      id,
      kind: 'builtin',
      name,
      schedule,
      enabled,
      configSignature,
      catchUp: 'skip',
      nextRunAt: nextOccurrence(schedule, this.now()),
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    });
  }
  start() {
    if (this.timer) return;
    const tick = () => {
      try {
        this.tick();
      } catch (error) {
        this.deps.logger?.(`Automations: ${String(error)}`);
      }
    };
    tick();
    this.timer = setInterval(tick, 30_000);
    this.timer.unref();
  }
  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    const active = [...this.active.values()];
    for (const entry of active) entry.controller.abort();
    await Promise.allSettled(active.map((entry) => entry.done));
  }
  snapshot(
    options: {
      jobId?: string;
      runId?: string;
      before?: string;
      limit?: number;
    } = {},
  ): AutomationSnapshot {
    const all = options.runId
      ? [this.deps.store.run(options.runId)]
      : this.deps.store
          .runs()
          .filter(
            (run) =>
              (!options.jobId || run.jobId === options.jobId) &&
              (!options.before || run.id < options.before),
          );
    const limit = Math.min(30, Math.max(1, options.limit ?? 20));
    return {
      jobs: this.deps.store.jobs(),
      runs: all.slice(0, limit).map((run) =>
        options.runId
          ? run
          : {
              ...run,
              guidance: undefined,
              tasteDraft: undefined,
              designDraft: undefined,
              summary: run.summary.slice(0, 4000),
            },
      ),
      pendingRuns: this.deps.store.runs().flatMap((run) =>
        run.status === 'running' || run.status === 'needs_review'
          ? [
              {
                id: run.id,
                jobName: run.jobName,
                status: run.status,
                startedAt: run.startedAt,
              },
            ]
          : [],
      ),
      ...(all.length > limit ? { nextBefore: all[limit - 1]!.id } : {}),
      connections: this.deps.connections(),
      scheduledWork: this.deps.scheduledWork(),
    };
  }
  private job(id: string) {
    const job = this.deps.store.jobs().find((entry) => entry.id === id);
    if (!job) throw new Error('Automation not found');
    return job;
  }
  private saveJob(job: AutomationJob) {
    this.deps.store.saveJob({ ...job, updatedAt: this.now().toISOString() });
    this.deps.changed?.();
  }
  private assertIdle(jobId: string) {
    if (this.active.has(jobId))
      throw new Error(
        'This automation already has a running job. Open it or cancel it before starting another.',
      );
  }
  async command(raw: AutomationCommand | unknown): Promise<AutomationSnapshot> {
    const command = AutomationCommandSchema.parse(raw);
    let runId: string | undefined,
      jobId: string | undefined,
      message: string | undefined;
    if (command.action === 'save') {
      this.deps.validateRepo(command.input.repoId);
      const previous = command.jobId ? this.job(command.jobId) : undefined;
      if (previous && previous.kind !== 'deck-designer')
        throw new Error('Use schedule controls to edit a built-in job.');
      jobId = previous?.id ?? uuidv7();
      const now = this.now().toISOString();
      this.saveJob({
        id: jobId,
        kind: 'deck-designer',
        name: command.input.name,
        input: command.input,
        enabled: command.input.enabled,
        catchUp: command.input.catchUp,
        schedule: command.input.schedule,
        nextRunAt: nextOccurrence(command.input.schedule, this.now()),
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
      });
    } else if (command.action === 'enable' || command.action === 'schedule') {
      const job = this.job(command.jobId);
      if (command.action === 'schedule') {
        job.schedule = command.schedule;
        if (job.input) job.input.schedule = command.schedule;
      } else {
        if (command.pausedUntil && new Date(command.pausedUntil) <= this.now())
          throw new Error('Choose a pause end in the future');
        job.enabled = command.enabled;
        job.pausedUntil = command.pausedUntil;
        if (job.input) job.input.enabled = command.enabled;
      }
      job.nextRunAt = nextOccurrence(
        job.schedule,
        new Date(job.pausedUntil ?? this.now()),
      );
      this.saveJob(job);
    } else if (command.action === 'run') {
      const job = this.job(command.jobId);
      runId = this.launch(
        job,
        job.kind === 'builtin' ? 'builtin' : command.stage,
        'manual',
      );
    } else if (command.action === 'cancel') {
      const run = this.deps.store.run(command.runId);
      const active = this.active.get(run.jobId);
      if (!active || active.runId !== run.id)
        throw new Error('This run has already ended');
      active.controller.abort();
      message =
        'Cancellation requested. Completed external edits remain available for review.';
    } else {
      const run = this.deps.store.run(command.runId);
      if (run.status === 'running')
        throw new Error('Wait for this run to finish before reviewing it');
      if (command.action === 'review') {
        if (command.decision === 'approve') {
          if (!['needs_review', 'approved'].includes(run.status))
            throw new Error('Only a completed proposal can be approved');
          if (!['design', 'revision'].includes(run.stage))
            throw new Error(
              'Choose a design proposal to approve. Save accepted taste drafts with save-guidance.',
            );
          if (
            !run.directions.some(
              (direction) => direction.id === command.directionId,
            )
          )
            throw new Error('Choose a direction from this run');
          run.selectedDirectionId = command.directionId;
          run.status = 'approved';
        } else run.status = 'archived';
        this.deps.store.saveRun(run);
      } else if (command.action === 'save-guidance') {
        if (
          !run.tasteDraft ||
          !run.designDraft ||
          !['needs_review', 'approved'].includes(run.status)
        )
          throw new Error('This run has no guidance ready to save');
        await this.deps.saveGuidance(run);
        run.status = 'approved';
        this.deps.store.saveRun(run);
        message =
          'Saved docs/taste.md and docs/design.md in the repository. Review and commit them so other worktrees can use them.';
      } else {
        const job = this.job(run.jobId);
        if (!run.input || job.kind !== 'deck-designer')
          throw new Error('This action is available for Deck designer runs');
        this.assertIdle(job.id);
        if (command.action === 'implement') {
          if (run.status !== 'approved' || !run.selectedDirectionId)
            throw new Error('Approve a design direction before implementation');
          if (
            this.deps.store
              .runs()
              .some(
                (entry) =>
                  entry.parentRunId === run.id &&
                  entry.stage === 'implementation' &&
                  !['failed', 'cancelled', 'interrupted'].includes(
                    entry.status,
                  ),
              )
          )
            throw new Error('This design already has an implementation run');
          runId = this.launch(
            { ...job, input: run.input },
            'implementation',
            'manual',
            run,
          );
        } else {
          if (run.stage === 'implementation')
            throw new Error(
              'Continue implementation changes on its saved branch. Revise the parent design to create a new proposal.',
            );
          run.feedback.push({
            at: this.now().toISOString(),
            text: command.feedback,
          });
          this.deps.store.saveRun(run);
          runId = this.launch(
            { ...job, input: run.input },
            run.stage === 'taste' ? 'taste' : 'revision',
            'manual',
            run,
          );
        }
      }
      this.deps.changed?.();
    }
    return {
      ...this.snapshot(),
      ...(runId ? { runId } : {}),
      ...(jobId ? { jobId } : {}),
      ...(message ? { message } : {}),
    };
  }
  tick() {
    const now = this.now();
    for (const job of this.deps.store.jobs()) {
      if (!this.deps.scheduledWork() && job.id !== 'builtin:prune') continue;
      if (!job.enabled || (job.pausedUntil && new Date(job.pausedUntil) > now))
        continue;
      if (!job.nextRunAt) {
        this.saveJob({ ...job, nextRunAt: nextOccurrence(job.schedule, now) });
        continue;
      }
      if (new Date(job.nextRunAt) > now) continue;
      const late = now.getTime() - Date.parse(job.nextRunAt) > 90_000;
      // Claim the scheduled occurrence before inference. A crash never replays it.
      this.saveJob({
        ...job,
        pausedUntil: undefined,
        nextRunAt: nextOccurrence(job.schedule, now),
      });
      if (this.active.has(job.id) || (late && job.catchUp === 'skip')) {
        const at = now.toISOString();
        this.deps.store.saveRun({
          id: uuidv7(),
          jobId: job.id,
          jobName: job.name,
          stage: job.kind === 'builtin' ? 'builtin' : 'design',
          trigger: 'scheduled',
          status: 'skipped',
          startedAt: at,
          finishedAt: at,
          summary: this.active.has(job.id)
            ? 'Previous run is still active.'
            : 'Scheduled time was missed while the computer was unavailable. Catch-up is disabled.',
          directions: [],
          feedback: [],
        });
      } else
        this.launch(
          job,
          job.kind === 'builtin' ? 'builtin' : 'design',
          late ? 'catch-up' : 'scheduled',
        );
    }
  }
  private launch(
    job: AutomationJob,
    stage: AutomationRun['stage'],
    trigger: AutomationRun['trigger'],
    parent?: AutomationRun,
  ): string {
    this.assertIdle(job.id);
    const run: AutomationRun = {
      id: uuidv7(),
      jobId: job.id,
      jobName: job.name,
      stage,
      trigger,
      status: 'running',
      startedAt: this.now().toISOString(),
      summary: 'Starting…',
      input: job.input,
      parentRunId: parent?.id,
      feedback: parent?.feedback ?? [],
      directions: stage === 'implementation' ? (parent?.directions ?? []) : [],
      selectedDirectionId:
        stage === 'implementation' ? parent?.selectedDirectionId : undefined,
    };
    this.deps.store.saveRun(run);
    const controller = new AbortController();
    // Microtask admission makes the active marker visible before any executor can finish.
    const done = Promise.resolve()
      .then(async () => {
        try {
          const result = await this.deps.execute(job, run, controller.signal);
          this.finish(
            run,
            controller.signal.aborted
              ? { ...result, status: 'cancelled' }
              : result,
          );
        } catch (error) {
          this.finish(run, {
            status: controller.signal.aborted ? 'cancelled' : 'failed',
            error: error instanceof Error ? error.message : String(error),
          });
        } finally {
          this.active.delete(job.id);
          this.deps.changed?.();
        }
      })
      .catch((error) => {
        this.deps.logger?.(
          `Could not persist automation result ${run.id}: ${String(error)}`,
        );
      });
    this.active.set(job.id, { runId: run.id, controller, done });
    this.deps.changed?.();
    return run.id;
  }
  private finish(run: AutomationRun, patch: Partial<AutomationRun>) {
    const finishedAt = this.now().toISOString();
    this.deps.store.saveRun({
      ...run,
      status: 'completed',
      ...patch,
      id: run.id,
      jobId: run.jobId,
      finishedAt,
      durationMs: Date.parse(finishedAt) - Date.parse(run.startedAt),
    });
  }
}
