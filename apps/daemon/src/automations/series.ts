import type { AutomationRun } from '@lucidity/shared';
import type { AutomationStore } from './store.js';

const COUNTED = ['completed', 'needs_review', 'approved', 'archived'];

/** The finished scheduled runs of one series, oldest first. Trials and failures do not use it up. */
export function countedRuns(store: AutomationStore, jobId: string, since: string): AutomationRun[] {
  return store.runs()
    .filter((run) => run.jobId === jobId && run.series?.since === since &&
      run.trigger !== 'manual' && COUNTED.includes(run.status))
    .reverse();
}
