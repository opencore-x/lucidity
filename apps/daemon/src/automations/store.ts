import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  AutomationJobSchema, AutomationRunSchema,
  type AutomationJob, type AutomationRun,
} from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';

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
        for (const job of jobs) if (!this.runtime.get('automation-jobs', job.id)) this.saveJob(job);
        for (const run of runs) if (!this.runtime.get('automation-runs', run.id)) this.saveRun(run);
        this.runtime.set('automation-migrations', directory, true);
      });
    }
  }
  jobs(): AutomationJob[] { return this.runtime.list<AutomationJob>('automation-jobs').map((job) => AutomationJobSchema.parse(job)); }
  saveJob(job: AutomationJob) { this.runtime.set('automation-jobs', job.id, AutomationJobSchema.parse(job)); }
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
  admit(run: AutomationRun, claim?: { job: AutomationJob; occurrence: string }): boolean {
    return this.runtime.transaction(() => {
      if (this.runtime.get('automation-runs', run.id)) return false;
      if (claim) {
        const current = this.runtime.get<AutomationJob>('automation-jobs', claim.job.id);
        const key = JSON.stringify([claim.job.id, claim.occurrence]);
        if (current?.nextRunAt !== claim.occurrence || this.runtime.get('automation-occurrences', key)) return false;
        this.runtime.set('automation-occurrences', key, run.id);
        this.saveJob(claim.job);
      }
      this.saveRun(run);
      return true;
    });
  }
}
