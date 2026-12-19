import { realpathSync } from 'node:fs';
import type { AgentProvider } from '@lucidity/runtime';
import type { CodeRequest } from '@lucidity/shared';
import type { RepoEntry } from '../config.js';
import type { SavedProviderRun } from '../providerRecovery.js';
import { AccountPolicyError, type ProviderAccountStore } from '../providerAccounts/store.js';
import type { RuntimeStore } from '../runtimeStore.js';
import type { RepositoryPolicy } from './repositoryPolicy.js';
import { resolveRepo } from './repos.js';
import type { WorkspaceRegistry } from './workspaceRegistry.js';

export type CodeOrigin = (request: CodeRequest, phase?: 'enqueue' | 'running') => string | undefined;

export function createCodeOrigin(deps: {
  accounts: ProviderAccountStore;
  policy: RepositoryPolicy;
  repos: () => RepoEntry[];
  workspaces: WorkspaceRegistry;
  runtime: RuntimeStore;
  defaultProvider: () => AgentProvider;
}): CodeOrigin {
  const { accounts, policy, workspaces, runtime } = deps;
  return (request, phase) => {
    if (!policy.active()) {
      // Only admission can establish a binding. An unlocked checkout without
      // a verifiable remote can still run, but cannot later claim a new one.
      if (phase !== 'enqueue') return;
      try {
        const { path } = workspaces.editorWorkspace({ ...request, checkout: !request.workerId }, true);
        return accounts.repository(path, { requireRemote: true });
      } catch { return undefined; }
    }
    const repos = deps.repos();
    const root = resolveRepo(request.repoId, repos)?.root;
    const resume = workspaces.resume(request);
    const previous = request.handoff ? workspaces.resume({ ...request, handoff: undefined, provider: undefined }) : undefined;
    const provider = request.provider ?? (resume ? undefined : deps.defaultProvider());
    const route = { provider, resume: previous ?? resume, handoff: request.handoff };
    const origin = request.recoveryOf
      ? policy.check(root, runtime.get<string>('code-run-origin', request.recoveryOf), route)
      : policy.origin(root, route);
    // Linked worktrees can have their own remote.origin.url.
    const worker = request.workerId ? workspaces.editorWorkspace(request, true, repos) : undefined;
    if (worker) policy.check(worker.path, origin);
    if (phase === 'running') {
      // A freshly selected default does not identify the provider already running.
      const run = runtime.get<SavedProviderRun>('provider-runs', request.id);
      if (!run?.cwd || !run.accountId || run.requestId !== request.id)
        throw new AccountPolicyError('Cannot verify the active turn’s account and checkout. The message will stay queued.');
      const checkout = worker?.path ?? (request.mode === 'in-place' && root ? realpathSync(root) : undefined);
      if (checkout && realpathSync(run.cwd) !== checkout)
        throw new AccountPolicyError('The active turn is running in a different checkout. The message will stay queued.');
      if (!checkout) policy.check(run.cwd, origin);
      accounts.selection(run.provider, origin, run.accountId);
    }
    return origin;
  };
}
