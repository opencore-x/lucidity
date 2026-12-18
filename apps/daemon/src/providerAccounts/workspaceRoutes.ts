import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeSession } from '@lucidity/runtime';
import type { AccountWorkspace, AccountWorkspaceRoute } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { RepoEntry } from '../config.js';
import { AccountPolicyError, repositoryFromOrigin, type ProviderAccountStore } from './store.js';

const exec = promisify(execFile);

/** Sidebar hints only. Dispatch still checks the live origin and execution identity. */
export async function workspaceAccountRoutes(scopes: AccountWorkspace[], store: ProviderAccountStore,
  registry: Pick<WorkspaceRegistry, 'editorWorkspace' | 'resume'>, allowlist: RepoEntry[]) {
  const checkout = (scope: AccountWorkspace) =>
    registry.editorWorkspace({ ...scope, checkout: !scope.workerId }, false, allowlist);

  async function read(scope: AccountWorkspace) {
    try {
      const { path, revision } = checkout(scope);
      const { stdout } = await exec('git', ['remote', 'get-url', '--all', 'origin'],
        { cwd: path, timeout: 3000, maxBuffer: 8192 });
      return { path, revision, repository: repositoryFromOrigin(stdout.trim(), true) };
    } catch { return undefined; }
  }

  // Bound Git subprocesses without blocking room traffic on a large sidebar.
  const origins: Awaited<ReturnType<typeof read>>[] = [];
  for (let i = 0; i < scopes.length; i += 4)
    origins.push(...await Promise.all(scopes.slice(i, i + 4).map(read)));

  return scopes.map((scope, index): AccountWorkspaceRoute => {
    const origin = origins[index];
    const unknown = { ...scope, state: 'unknown' as const };
    if (!origin) return unknown;
    try {
      const { path, revision } = checkout(scope);
      if (path !== origin.path || revision !== origin.revision) return unknown;
      const accountId = store.exclusiveAccountId(origin.repository);
      // No provider filter here. A saved Claude session can conflict with a new Codex lock.
      const resume = registry.resume({ ...scope, mode: scope.workerId ? 'worktree' : 'in-place', id: '', prompt: '' });
      if (resume) {
        const session = decodeSession(resume);
        try { store.selection(session.provider, origin.repository, session.accountId ?? 'current'); }
        catch (error) {
          if (error instanceof AccountPolicyError) return { ...scope, revision, state: 'conflict', accountId };
          throw error;
        }
      }
      return accountId ? { ...scope, revision, state: 'exclusive', accountId } : { ...scope, revision, state: 'ordinary' };
    } catch { return unknown; }
  });
}
