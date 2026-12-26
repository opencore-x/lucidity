import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  AutomationJobSchema, AutomationRunSchema,
  type AutomationJob, type AutomationRun,
} from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';

const JOBS = 'automation-jobs';
/**
 * Jobs with a plan live apart. An older daemon never reads this, so it cannot run one while
 * dropping the triggers or actions it does not know.
 */
const PLAN_JOBS = 'automation-plan-jobs';

/** The daemon owns admission and execution. Legacy JSON remains untouched after import. */
export class AutomationStore {
  readonly runtime: RuntimeStore;
  constructor(readonly directory: string, runtime?: RuntimeStore) {
    mkdirSync(join(directory, 'runs'), { recursive: true, mode: 0o700 });
    this.runtime = runtime ?? new RuntimeStore(join(directory, 'automations.sqlite'));
    if (!this.runtime.get('automation-migrations', directory)) {
      const path = join(directory, 'jobs.json');
      const jobs = existsSync(path) ? AutomationJobSchema.array().parse(JSON.parse(readFileSync(path, 'utf8'))) : [];
      const runs = readdirSync(join(directory, 'runs')).filter((name) => name.endsWith('.json')).map((name) =>
        AutomationRunSchema.parse(JSON.parse(readFileSync(join(directory, 'runs', name), 'utf8'))));
      this.runtime.transaction(() => {
        for (const job of jobs) if (!this.storedJob(job.id)) this.saveJob(job);
        for (const run of runs) if (!this.runtime.get('automation-runs', run.id)) this.saveRun(run);
        this.runtime.set('automation-migrations', directory, true);
      });
    }
  }
  jobs(): AutomationJob[] {
    return [...this.runtime.list<AutomationJob>(JOBS), ...this.runtime.list<AutomationJob>(PLAN_JOBS)]
      .map((job) => AutomationJobSchema.parse(job))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  private storedJob(id: string) {
    return this.runtime.get<AutomationJob>(JOBS, id) ?? this.runtime.get<AutomationJob>(PLAN_JOBS, id);
  }
  saveJob(job: AutomationJob) {
    const parsed = AutomationJobSchema.parse(job);
    // Callers hold the transaction; writing before deleting never leaves the job in neither.
    this.runtime.set(parsed.plan ? PLAN_JOBS : JOBS, job.id, parsed);
    this.runtime.delete(parsed.plan ? JOBS : PLAN_JOBS, job.id);
  }
  run(id: string): AutomationRun {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('Invalid run ID');
    const run = this.runtime.get('automation-runs', id);
    if (!run) throw new Error('Automation run not found');
    return AutomationRunSchema.parse(run);
  }
  saveRun(run: AutomationRun) { this.runtime.set('automation-runs', run.id, AutomationRunSchema.parse(run)); }
  runs(): AutomationRun[] {
    return this.runtime.list<AutomationRun>('automation-runs').map((run) => AutomationRunSchema.parse(run)).sort((a, b) => b.id.localeCompare(a.id));
  }
  /** Advancing a schedule and accepting its one run commit together, including skipped occurrences. */
  admit(run: AutomationRun, claim?: { job: AutomationJob; occurrence: string }, also?: () => void): boolean {
    return this.runtime.transaction(() => {
      if (this.runtime.get('automation-runs', run.id)) return false;
      if (claim) {
        const current = this.storedJob(claim.job.id);
        const key = JSON.stringify([claim.job.id, claim.occurrence]);
        if (current?.nextRunAt !== claim.occurrence || this.runtime.get('automation-occurrences', key)) return false;
        this.runtime.set('automation-occurrences', key, run.id);
        this.saveJob(claim.job);
      }
      this.saveRun(run);
      also?.();
      return true;
    });
  }
}
