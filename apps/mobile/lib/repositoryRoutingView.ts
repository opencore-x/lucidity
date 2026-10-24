import type { RepositoryRun } from '@lucidity/shared';
export const repositoryScopeLabel = (scope: string) =>
  scope.startsWith('project:')
    ? 'this project'
    : scope.startsWith('task:')
      ? 'this task'
      : 'this conversation';
export const repositoryRunLabel = (state: RepositoryRun['state']) =>
  ({
    selected: 'Starting',
    verifying: 'Checking repository',
    working: 'Working in Code',
    completed: 'Ready to review',
    stopped: 'Stopped, work preserved',
    failed: 'Needs review, work preserved',
    corrected: 'Previous destination, work preserved',
  })[state];
