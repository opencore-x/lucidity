import { isDeepStrictEqual } from 'node:util';
import { Cron } from 'croner';
import { uuidv7 } from 'uuidv7';
import {
  AutomationCommandSchema,
  type AutomationCommand,
  type AutomationJob,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationSnapshot,
  type AutomationInput,
  isDesignerInput,
  planNeedsApproval,
  isSupportedPlan,
  type AutomationChatPost,
  type AutomationRunEvent,
  type AutomationTrigger,
} from '@lucidity/shared';
import { checkTriggers, type TriggerSignals, type TriggerState } from './triggers.js';
import { clearApproval, isApproved, planHash, readApproval, saveApproval } from './approval.js';
import { countedRuns } from './series.js';
import { AutomationStore } from './store.js';
import { WorkflowInterrupted } from './workflow.js';
import type { WorkAdmission } from '../updates/admission.js';

export function nextOccurrence(
  schedule: AutomationSchedule,
  after: Date,
): string | null {
  if (schedule.frequency === 'manual') return null;
  const [hour, minute] = schedule.time.split(':');
  const expression =
    schedule.frequency === 'interval'
      ? `0 */${schedule.everyHours} * * *`
      : schedule.frequency === 'monthly'
        ? `${minute} ${hour} ${schedule.dayOfMonth ?? 1} * *`
        : `${minute} ${hour} * * ${schedule.frequency === 'weekly' ? schedule.dayOfWeek : schedule.frequency === 'weekdays' ? '1-5' : '*'}`;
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

const TRIGGERS = 'automation-triggers';
const WAITING_POSTS = 'automation-waiting-posts';
interface SavedTriggers {
  key?: string;
  since?: string;
  states?: TriggerState[];
}

export interface AutomationServiceDeps {
  store: AutomationStore;
  admission?: WorkAdmission;
  resumable?: (job: AutomationJob) => boolean;
  execute: (
    job: AutomationJob,
    run: AutomationRun,
    signal: AbortSignal,
  ) => Promise<Partial<AutomationRun>>;
  validateRepo: (id: string) => void;
  repositoryOrigin?: (input: AutomationInput) => string | undefined;
  saveGuidance: (run: AutomationRun) => Promise<string | void>;
  validateInput?: (input: AutomationInput) => void;
  computerName?: string;
  supportedSources?: () => AutomationSnapshot['supportedSources'];
  connections: () => AutomationSnapshot['connections'];
  scheduledWork: () => boolean;
  now?: () => Date;
  collectGrant?: (jobId: string, hash: string) => Promise<boolean>;
  signals?: TriggerSignals;
  postChat?: (chat: { repoId: string; workerId?: string }, post: { runId: string; name: string; text: string }) => AutomationChatPost;
  /** Calls back whenever a Code or chat turn ends; returns the unsubscribe. */
  onTurnEnd?: (listener: () => void) => () => void;
  /** Refuses a plan this computer cannot carry out, before it is saved. */
  validatePlan?: (plan: NonNullable<AutomationJob['plan']>) => void;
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
  private unsubscribeResume?: () => void;
  private unsubscribeTurns?: () => void;
  private readonly now: () => Date;
  constructor(private readonly deps: AutomationServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    for (const run of deps.store.runs()) {
      if (run.status === 'running' && run.workflow) continue;
      if (run.status === 'running')
        this.finish(run, {
          status: 'interrupted',
          error:
            'The computer restarted before this run finished. Review any saved or external output before retrying.',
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
    if (previous?.configSignature === configSignature) {
      if (previous.name !== name) {
        this.deps.store.saveJob({ ...previous, name, updatedAt: this.now().toISOString() });
      }
      return;
    }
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
    this.unsubscribeResume = this.deps.admission?.onResume(tick);
    // After the turn's own bookkeeping has committed, and never once stopped.
    this.unsubscribeTurns = this.deps.onTurnEnd?.(() => setImmediate(() => { if (this.timer) this.deliverPosts(); }));
    tick();
    this.timer = setInterval(tick, 30_000);
    this.timer.unref();
  }
  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.unsubscribeResume?.();
    this.unsubscribeTurns?.();
    this.unsubscribeResume = undefined;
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
    const history = this.deps.store.runs();
    const all = options.runId
      ? [this.deps.store.run(options.runId)]
      : history.filter(
          (run) =>
            (!options.jobId || run.jobId === options.jobId) &&
            (!options.before || run.id < options.before),
        );
    const limit = Math.min(30, Math.max(1, options.limit ?? 20));
    return {
      jobs: this.deps.store.jobs().map((job) => this.withPlanState(job)),
      runs: all.slice(0, limit).map((run) =>
        options.runId
          ? run
          : {
              ...run,
              guidance: undefined,
              tasteDraft: undefined,
              designDraft: undefined,
              plan: undefined,
              data: run.data && {
                ...run.data,
                script: run.data.script && { ...run.data.script, output: run.data.script.output.slice(-1000) },
              },
              summary: run.summary.slice(0, 4000),
            },
      ),
      pendingRuns: history.flatMap((run) =>
        (run.status === 'running' ||
          run.status === 'needs_review' ||
          run.status === 'failed' ||
          run.status === 'interrupted') &&
        !run.acknowledgedAt
          ? [
              {
                id: run.id,
                jobName: run.jobName,
                jobId: run.jobId,
                status: run.status,
                startedAt: run.startedAt,
              },
            ]
          : [],
      ),
      ...(all.length > limit ? { nextBefore: all[limit - 1]!.id } : {}),
      connections: this.deps.connections(),
      scheduledWork: this.deps.scheduledWork(),
      computerName: this.deps.computerName,
      supportedSources: this.deps.supportedSources?.(),
    };
  }
  private job(id: string) {
    const job = this.deps.store.jobs().find((entry) => entry.id === id);
    if (!job) throw new Error('Automation not found');
    return job;
  }
  private saveJob(job: AutomationJob, bindRepository = false) {
    const store = this.deps.store;
    if (job.enabled && job.series?.endedAt) job = { ...job, series: { since: this.now().toISOString() } };
    const origin = bindRepository && job.input ? this.deps.repositoryOrigin?.(job.input) : undefined;
    store.runtime.transaction(() => {
      // Turning a watching automation on starts from now; what happened while it was off is not news.
      if (job.enabled && this.watches(job) && !store.jobs().find((entry) => entry.id === job.id)?.enabled)
        store.runtime.set(TRIGGERS, job.id, { since: this.now().toISOString() });
      store.saveJob({ ...job, updatedAt: this.now().toISOString() });
      // An approval is for exact content. Any change drops it, including a change back.
      const approval = readApproval(store, job.id);
      if (approval && !(job.plan && job.input && planHash(job.input, job.plan) === approval.hash))
        clearApproval(store, job.id);
      if (bindRepository) {
        if (origin) store.runtime.set('automation-job-origin', job.id, origin);
        else store.runtime.delete('automation-job-origin', job.id);
      }
    });
    this.deps.changed?.();
  }
  /** Kept while the triggers are unchanged, so approving another edit does not replay an event. */
  private triggerStates(job: AutomationJob): TriggerState[] {
    const saved = this.deps.store.runtime.get<SavedTriggers>(TRIGGERS, job.id);
    return saved?.key === JSON.stringify(job.plan?.triggers) ? saved?.states ?? [] : [];
  }
  /** The approval and starting point of a job that is waiting for an event right now. */
  private readyToWatch(job: AutomationJob) {
    if (!job.enabled || !job.input || !this.watches(job) || this.awaitingApproval(job) || this.hasAccepted(job.id)) return;
    if (job.pausedUntil && new Date(job.pausedUntil) > this.now()) return;
    if (job.plan!.until && Date.parse(job.plan!.until) <= this.now().getTime()) return;
    const approval = readApproval(this.deps.store, job.id);
    if (!approval) return;
    const since = this.deps.store.runtime.get<SavedTriggers>(TRIGGERS, job.id)?.since;
    return { hash: approval.hash, since: Math.max(Date.parse(approval.approvedAt), since ? Date.parse(since) : 0) };
  }
  private checking = false;
  /** Looks for the events approved automations wait for. Separate from the tick, which must not wait. */
  async checkTriggers(): Promise<void> {
    const signals = this.deps.signals;
    if (!signals || this.checking || !this.deps.scheduledWork() || this.deps.admission?.accepting === false) return;
    this.checking = true;
    try {
      // One automation that cannot be checked must not silence the others.
      for (const job of this.deps.store.jobs()) {
        try {
          const ready = this.readyToWatch(job);
          if (!ready) continue;
          const check = await checkTriggers(
            job.plan!.triggers as AutomationTrigger[],
            this.triggerStates(job),
            signals,
            { approvedAt: ready.since, now: this.now().getTime(), timezone: job.schedule.timezone },
          );
          // It may have changed while the signals were read.
          const current = this.deps.store.jobs().find((entry) => entry.id === job.id);
          if (!current || this.readyToWatch(current)?.hash !== ready.hash) continue;
          const save = (states: TriggerState[]) => this.deps.store.runtime.set(TRIGGERS, job.id,
            { ...this.deps.store.runtime.get<SavedTriggers>(TRIGGERS, job.id), key: JSON.stringify(current.plan!.triggers), states });
          if (check.event)
            this.launch(current, 'agent', 'scheduled', undefined, undefined,
              { event: check.event, commit: () => save(check.fired) });
          else save(check.idle);
        } catch (error) {
          this.deps.logger?.(`Could not check the triggers of ${job.id}: ${String(error)}`);
        }
      }
    } finally {
      this.checking = false;
    }
  }
  private assertNotPast(job: AutomationJob) {
    if (job.plan?.until && Date.parse(job.plan.until) <= this.now().getTime())
      throw new Error('The end date has passed. Choose a new one before turning this on.');
  }
  /** Whether a scheduled run starting now is the one that closes the series. */
  private closesSeries(job: AutomationJob, done: number) {
    const { maxRuns, until } = job.plan!;
    if (maxRuns && done + 1 >= maxRuns) return true;
    if (!until) return false;
    if (job.schedule.frequency === 'manual') return Date.parse(until) <= this.now().getTime();
    const next = nextOccurrence(job.schedule, this.now());
    return Date.parse(until) <= this.now().getTime() || !next || Date.parse(next) > Date.parse(until);
  }
  private awaitingApproval(job: AutomationJob) {
    // A plan holding anything unknown never runs, whatever was approved.
    return !!job.input && !!job.plan && (!isSupportedPlan(job.plan) ||
      (planNeedsApproval(job.plan) && !isApproved(this.deps.store, job.id, job.input, job.plan)));
  }
  private waitingReason(job: AutomationJob) {
    return job.plan && !isSupportedPlan(job.plan)
      ? 'This automation needs a newer version of Lucidity on this computer.'
      : 'Approve this automation in Lucidity Build, under Automations, before running it.';
  }
  private watches(job: AutomationJob) {
    return !!job.plan?.triggers?.length;
  }
  private withPlanState(job: AutomationJob): AutomationJob {
    if (!job.plan || !job.input) return job;
    const hash = planHash(job.input, job.plan);
    const approval = readApproval(this.deps.store, job.id);
    const problem = this.triggerStates(job)
      .flatMap((state) => (state.problem ? [state.problem] : [])).join(' ');
    return {
      ...job,
      planState: {
        ...(problem ? { problem } : {}),
        hash,
        needsApproval: this.awaitingApproval(job),
        ...(approval?.hash === hash ? { approvedAt: approval.approvedAt } : {}),
      },
    };
  }
  private async approve(jobId: string, hash: string, enable?: boolean) {
    const current = () => {
      const job = this.job(jobId);
      if (!job.plan || !job.input || planHash(job.input, job.plan) !== hash)
        throw new Error('This automation changed after you read it. Review it again before approving.');
      return { ...job, input: job.input };
    };
    current();
    if (!this.deps.collectGrant || !(await this.deps.collectGrant(jobId, hash)))
      throw new Error('Only you can approve this, from the Lucidity app.');
    // It may have been edited while the grant was being collected.
    const job = current();
    saveApproval(this.deps.store, jobId, { hash, approvedAt: this.now().toISOString() });
    // "For three days" starts counting from the approval, unless the series is already under way.
    if (job.series && !countedRuns(this.deps.store, jobId, job.series.since).length)
      job.series = { since: this.now().toISOString() };
    if (enable && (job.schedule.frequency !== 'manual' || this.watches(job))) {
      this.assertNotPast(job);
      this.deps.validateInput?.(job.input);
      job.enabled = job.input.enabled = true;
      job.pausedUntil = undefined;
      job.nextRunAt = nextOccurrence(job.schedule, this.now());
    }
    this.saveJob(job);
  }
  private assertIdle(jobId: string) {
    if (this.active.has(jobId) || this.deps.store.runs().some((run) => run.jobId === jobId && run.status === 'running'))
      throw new Error(
        'This automation already has a running job. Open it or cancel it before starting another.',
      );
  }
  async command(raw: AutomationCommand | unknown): Promise<AutomationSnapshot> {
    const command = AutomationCommandSchema.parse(raw);
    const execute = () => this.executeCommand(command);
    if (!this.deps.admission) return execute();
    return command.action === 'cancel'
      ? this.deps.admission.control(execute)
      : this.deps.admission.run(execute);
  }
  private async executeCommand(command: AutomationCommand): Promise<AutomationSnapshot> {
    let runId: string | undefined,
      jobId: string | undefined,
      message: string | undefined;
    if (command.action === 'save') {
      if (command.input.repoId) this.deps.validateRepo(command.input.repoId);
      const previous = command.jobId ? this.job(command.jobId) : undefined;
      if (previous?.kind === 'builtin')
        throw new Error('Use schedule controls to edit a built-in job.');
      if (previous?.input && previous.input.workflow !== command.input.workflow)
        throw new Error(
          'Create a separate automation to change workflow type.',
        );
      if (command.input.enabled) {
        if (command.input.schedule.frequency === 'manual' && !previous?.plan?.triggers?.length)
          throw new Error('Choose a schedule before enabling recurring runs.');
        this.deps.validateInput?.(command.input);
      }
      jobId = previous?.id ?? uuidv7();
      const now = this.now().toISOString();
      this.saveJob({
        id: jobId,
        kind: isDesignerInput(command.input) ? 'deck-designer' : 'agent',
        name: command.input.name,
        input: command.input,
        ...(previous?.plan ? { plan: previous.plan, series: previous.series } : {}),
        enabled: command.input.enabled,
        pausedUntil: command.input.enabled ? previous?.pausedUntil : undefined,
        catchUp: command.input.catchUp,
        schedule: command.input.schedule,
        nextRunAt: nextOccurrence(
          command.input.schedule,
          new Date(
            Math.max(
              Date.parse(now),
              command.input.enabled && previous?.pausedUntil
                ? Date.parse(previous.pausedUntil)
                : 0,
            ),
          ),
        ),
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
      }, true);
    } else if (command.action === 'enable' || command.action === 'schedule') {
      const job = this.job(command.jobId);
      if (command.action === 'schedule') {
        job.schedule = command.schedule;
        if (command.schedule.frequency === 'manual' && !this.watches(job)) {
          job.enabled = false;
          if (job.input) job.input.enabled = false;
        }
        if (job.input) job.input.schedule = command.schedule;
      } else {
        if (command.enabled && job.schedule.frequency === 'manual' && !this.watches(job))
          throw new Error(
            'Choose a schedule before turning this automation on. Run now is available anytime.',
          );
        if (command.enabled && job.input) this.deps.validateInput?.(job.input);
        if (command.enabled) this.assertNotPast(job);
        if (command.pausedUntil && new Date(command.pausedUntil) <= this.now())
          throw new Error('Choose a pause end in the future');
        job.enabled = command.enabled;
        job.pausedUntil = command.pausedUntil;
        if (job.input) job.input.enabled = command.enabled;
      }
      job.nextRunAt = nextOccurrence(
        job.schedule,
        new Date(
          Math.max(
            this.now().getTime(),
            job.pausedUntil ? Date.parse(job.pausedUntil) : 0,
          ),
        ),
      );
      this.saveJob(job);
    } else if (command.action === 'plan') {
      const job = this.job(command.jobId);
      if (job.input?.workflow !== 'agent')
        throw new Error('Scripts can be added to custom automations only.');
      jobId = job.id;
      if (command.plan?.until && Date.parse(command.plan.until) <= this.now().getTime())
        throw new Error('Choose an end date in the future.');
      if (command.plan) this.deps.validatePlan?.(command.plan);
      // Choosing another chat is not new work, so a series under way carries on.
      const sameWork = !!job.plan && !!command.plan &&
        isDeepStrictEqual({ ...job.plan, chat: undefined }, { ...command.plan, chat: undefined });
      this.saveJob({
        ...job,
        plan: command.plan ?? undefined,
        series: !command.plan ? undefined : sameWork ? job.series : { since: this.now().toISOString() },
      });
    } else if (command.action === 'approve-plan') {
      jobId = command.jobId;
      await this.approve(command.jobId, command.hash, command.enable);
      message = 'Approved.';
    } else if (command.action === 'run') {
      const job = this.job(command.jobId);
      if (this.awaitingApproval(job)) throw new Error(this.waitingReason(job));
      runId = this.launch(
        job,
        job.kind === 'builtin'
          ? 'builtin'
          : job.kind === 'agent'
            ? 'agent'
            : command.stage === 'agent'
              ? 'design'
              : command.stage,
        'manual',
      );
    } else if (command.action === 'cancel') {
      const run = this.deps.store.run(command.runId);
      const active = this.active.get(run.jobId);
      if (run.status !== 'running') throw new Error('This run has already ended');
      this.deps.store.saveRun({ ...run, cancelRequested: true });
      if (active?.runId === run.id) active.controller.abort();
      else this.finish(run, { status: 'cancelled', cancelRequested: true });
      message =
        'Cancellation requested. Completed external edits remain available for review.';
    } else {
      const run = this.deps.store.run(command.runId);
      if (run.status === 'running')
        throw new Error('Wait for this run to finish before reviewing it');
      if (command.action === 'acknowledge') {
        run.acknowledgedAt = this.now().toISOString();
        this.deps.store.saveRun(run);
      } else if (command.action === 'review') {
        if (command.decision === 'approve') {
          if (!['needs_review', 'approved'].includes(run.status))
            throw new Error('Only a completed proposal can be approved');
          if (!['agent', 'design', 'revision'].includes(run.stage))
            throw new Error(
              'Choose a design proposal to approve. Save accepted taste drafts with save-guidance.',
            );
          if (
            run.stage !== 'agent' &&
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
        const saved = await this.deps.saveGuidance(run);
        run.status = 'approved';
        this.deps.store.saveRun(run);
        message =
          saved ??
          'Saved docs/taste.md and docs/design.md in the repository. Review and commit them so other worktrees can use them.';
      } else {
        const job = this.job(run.jobId);
        if (!run.input || job.kind === 'builtin')
          throw new Error('This action is available for custom automations');
        this.assertIdle(job.id);
        if (command.action === 'implement') {
          if (!isDesignerInput(run.input) || !run.input.repoId)
            throw new Error(
              'Implementation requires a UI design created with a selected project repository.',
            );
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
            run.stage === 'agent'
              ? 'agent'
              : run.stage === 'taste'
                ? 'taste'
                : 'revision',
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
    if (this.deps.admission?.accepting === false) return;
    const now = this.now();
    this.resumeAccepted(now);
    this.deliverPosts();
    void this.checkTriggers();
    for (const job of this.deps.store.jobs()) {
      if (!this.deps.scheduledWork() && job.id !== 'builtin:prune') continue;
      if (!job.enabled || (job.pausedUntil && new Date(job.pausedUntil) > now))
        continue;
      if (job.schedule.frequency === 'manual') {
        if (this.watches(job) && job.plan!.until && Date.parse(job.plan!.until) <= now.getTime() && !this.hasAccepted(job.id))
          this.saveJob({ ...job, enabled: false, ...(job.input ? { input: { ...job.input, enabled: false } } : {}),
            series: { since: job.series?.since ?? job.plan!.until, endedAt: now.toISOString() } });
        continue;
      }
      // The computer can be off for the last scheduled time; the verdict is still owed.
      const overdue = job.plan?.until;
      if (overdue && Date.parse(overdue) <= now.getTime() && !job.series?.endedAt &&
          !this.hasAccepted(job.id) && !this.awaitingApproval(job) &&
          !this.deps.store.runs().some((run) =>
            run.jobId === job.id && Date.parse(run.startedAt) >= Date.parse(overdue))) {
        // Claim an occurrence that is also due, so it is not recorded again as skipped.
        const due = !!job.nextRunAt && new Date(job.nextRunAt) <= now;
        this.launch(job, 'agent', 'catch-up', undefined, due
          ? { occurrence: job.nextRunAt!, job: { ...job, pausedUntil: undefined, nextRunAt: nextOccurrence(job.schedule, now) } }
          : undefined);
        continue;
      }
      if (!job.nextRunAt) {
        this.saveJob({ ...job, nextRunAt: nextOccurrence(job.schedule, now) });
        continue;
      }
      if (new Date(job.nextRunAt) > now) continue;
      const late = now.getTime() - Date.parse(job.nextRunAt) > 90_000;
      // The occurrence and its run are admitted in the same transaction.
      const claim = { occurrence: job.nextRunAt, job: {
        ...job,
        pausedUntil: undefined,
        nextRunAt: nextOccurrence(job.schedule, now),
      } };
      const unapproved = this.awaitingApproval(job);
      if (unapproved || this.hasAccepted(job.id) || (late && job.catchUp === 'skip')) {
        const at = now.toISOString();
        this.deps.store.admit({
          id: uuidv7(),
          jobId: job.id,
          jobName: job.name,
          stage:
            job.kind === 'builtin'
              ? 'builtin'
              : job.kind === 'agent'
                ? 'agent'
                : 'design',
          trigger: 'scheduled',
          status: 'skipped',
          startedAt: at,
          finishedAt: at,
          summary: unapproved
            ? 'Waiting for your approval. Open it in Lucidity Build, under Automations, to review what it can do.'
            : this.hasAccepted(job.id)
            ? 'Previous run is still active.'
            : 'Scheduled time was missed while the computer was unavailable. Catch-up is disabled.',
          directions: [],
          feedback: [],
        }, claim);
      } else
        this.launch(
          job,
          job.kind === 'builtin'
            ? 'builtin'
            : job.kind === 'agent'
              ? 'agent'
              : 'design',
          late ? 'catch-up' : 'scheduled',
          undefined, claim,
        );
    }
  }
  private launch(
    job: AutomationJob,
    stage: AutomationRun['stage'],
    trigger: AutomationRun['trigger'],
    parent?: AutomationRun,
    claim?: { job: AutomationJob; occurrence: string },
    extra?: { event: AutomationRunEvent; commit: () => void },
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
      ...(this.deps.resumable?.(job) ? { workflow: { version: 1, attempts: 1, possibleAdditionalCost: false, steps: [] } } : {}),
      input: job.input,
      plan: job.plan,
      event: extra?.event,
      ...this.seriesPosition(job, trigger),
      parentRunId: parent?.id,
      feedback: parent?.feedback ?? [],
      directions: stage === 'implementation' ? (parent?.directions ?? []) : [],
      selectedDirectionId:
        stage === 'implementation' ? parent?.selectedDirectionId : undefined,
    };
    if (!this.deps.store.admit(run, claim, extra?.commit)) return run.id;
    this.executeAccepted(job, run);
    return run.id;
  }
  private seriesPosition(job: AutomationJob, trigger: AutomationRun['trigger']) {
    if (!job.series || !(job.plan?.maxRuns || job.plan?.until)) return {};
    const done = countedRuns(this.deps.store, job.id, job.series.since).length;
    return {
      series: {
        since: job.series.since,
        index: done + 1,
        final: trigger !== 'manual' && this.closesSeries(job, done),
      },
    };
  }
  private hasAccepted(jobId: string) {
    return this.active.has(jobId) || this.deps.store.runs().some((run) => run.jobId === jobId && run.status === 'running');
  }
  private resumeAccepted(now: Date) {
    for (const run of this.deps.store.runs()) {
      if (run.status !== 'running' || this.active.has(run.jobId)) continue;
      const job = this.deps.store.jobs().find((job) => job.id === run.jobId);
      if (run.cancelRequested) { this.finish(run, { status: 'cancelled' }); continue; }
      if (!job || !this.deps.resumable?.(job) || run.workflow?.version !== 1) {
        this.finish(run, { status: 'interrupted', error: 'This saved workflow cannot resume with the installed version.' });
        continue;
      }
      if (!this.deps.scheduledWork() || !job.enabled || (job.pausedUntil && new Date(job.pausedUntil) > now)) continue;
      const resumed = { ...run, workflow: { ...run.workflow, attempts: run.workflow.attempts + 1 } };
      this.deps.store.saveRun(resumed);
      this.executeAccepted(job, resumed);
    }
  }
  private executeAccepted(job: AutomationJob, run: AutomationRun) {
    const controller = new AbortController();
    // Microtask admission makes the active marker visible before any executor can finish.
    const execute = () => Promise.resolve()
      .then(async () => {
        try {
          const result = await this.deps.execute(job, run, controller.signal);
          if (controller.signal.aborted && run.workflow && !this.deps.store.run(run.id).cancelRequested) return;
          this.finish(run, controller.signal.aborted ? { ...result, status: 'cancelled' } : result);
        } catch (error) {
          if (controller.signal.aborted && run.workflow && !this.deps.store.run(run.id).cancelRequested) return;
          this.finish(run, {
            status: controller.signal.aborted ? 'cancelled' : error instanceof WorkflowInterrupted ? 'interrupted' : 'failed',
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
    const done = this.deps.admission ? this.deps.admission.run(execute) : execute();
    this.active.set(job.id, { runId: run.id, controller, done });
    this.deps.changed?.();
  }
  private finish(run: AutomationRun, patch: Partial<AutomationRun>) {
    const finishedAt = this.now().toISOString();
    this.deps.store.saveRun({
      ...this.deps.store.run(run.id),
      status: 'completed',
      ...patch,
      id: run.id,
      jobId: run.jobId,
      finishedAt,
      durationMs: Date.parse(finishedAt) - Date.parse(run.startedAt),
    });
    this.postResult(run.id);
    this.endSeries(run.id, finishedAt);
  }
  /** Results whose chat was mid-turn. Saved, so a restart loses none. */
  deliverPosts() {
    for (const runId of this.deps.store.runtime.list<string>(WAITING_POSTS).sort()) {
      try {
        this.postResult(runId);
      } catch (error) {
        this.deps.logger?.(`Could not post an automation result: ${String(error)}`);
      }
    }
  }
  /** Puts a finished result in the chat the approved plan names. It stays in Automations either way. */
  private postResult(runId: string) {
    const run = this.deps.store.run(runId);
    const chat = run.plan?.chat;
    const waiting = run.chatPost?.status === 'waiting';
    if (!chat || (run.chatPost && !waiting) || !this.deps.postChat || !['completed', 'needs_review'].includes(run.status)) return;
    const job = this.deps.store.jobs().find((entry) => entry.id === run.jobId);
    // Only while the approval for exactly what this run was given still stands.
    const approved = !!job && !!run.input && !this.awaitingApproval(job) &&
      readApproval(this.deps.store, run.jobId)?.hash === planHash(run.input, run.plan!);
    if (!approved && !waiting) return;
    if (!approved) run.chatPost = { status: 'skipped', detail: 'Its approval changed before it could be posted.' };
    else try {
      run.chatPost = this.deps.postChat(chat, { runId: run.id, name: run.jobName, text: run.summary });
    } catch (error) {
      run.chatPost = { status: 'failed', detail: (error instanceof Error ? error.message : String(error)).slice(0, 200) };
    }
    const { status } = run.chatPost;
    this.deps.store.runtime.transaction(() => {
      this.deps.store.saveRun(run);
      if (status === 'waiting') this.deps.store.runtime.set(WAITING_POSTS, run.id, run.id);
      else this.deps.store.runtime.delete(WAITING_POSTS, run.id);
    });
  }
  /** A successful last run turns the automation off. A failed one is tried again next time. */
  private endSeries(runId: string, at: string) {
    const run = this.deps.store.run(runId);
    if (!run.series?.final || !['completed', 'needs_review'].includes(run.status)) return;
    const job = this.deps.store.jobs().find((entry) => entry.id === run.jobId);
    if (job?.series?.since !== run.series.since) return;
    this.saveJob({
      ...job,
      enabled: false,
      ...(job.input ? { input: { ...job.input, enabled: false } } : {}),
      series: { ...job.series, endedAt: at },
    });
  }
}
