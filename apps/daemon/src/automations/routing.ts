import { usesRepository, type AutomationInput, type AutomationRun } from '@lucidity/shared';
import type { RepositoryPolicy } from '../coding/repositoryPolicy.js';
import type { AutomationStore } from './store.js';

export function repositoryId(input: AutomationInput) {
  return input.workflow === 'agent' && !usesRepository(input.sources) ? undefined : input.repoId;
}

/** A run can inherit proposals and feedback from before a repository or policy change. */
export function automationScope(store: AutomationStore, run: AutomationRun, root: string | undefined,
  policy?: RepositoryPolicy) {
  if (!run.input) throw new Error('Automation instructions are missing.');
  const provider = run.input.provider;
  const origin = root ? policy?.origin(root, { provider }) : undefined;
  const matches = (id: string) => !policy?.active() ||
    store.runtime.get('automation-run-origin', id) === (origin ?? 'no-repository');
  if (origin && store.runtime.get('automation-job-origin', run.jobId) !== origin)
    throw new Error('Review the repository and save this automation again before running it. Its Git origin changed or was not verified.');
  if (run.parentRunId && !matches(run.parentRunId))
    throw new Error('The previous run belongs to a different or unverified repository. Start a new run.');
  if (policy?.active()) store.runtime.set('automation-run-origin', run.id, origin ?? 'no-repository');
  return {
    origin,
    matches,
    checkWorkspace: (path: string) => root ? policy?.check(path, origin, { provider }) : policy?.scratch(path),
  };
}
