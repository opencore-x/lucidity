import { existsSync } from 'node:fs';
import type { AgentCommandContext } from '@lucidity/shared';
import type { ExecutorRunInput } from '@lucidity/runtime';
import type { RepoEntry } from '../config.js';
import { resolveRepo } from './repos.js';
import { sessionWorktreePath } from './worktree.js';

/** Discovery reads the existing workspace; it must never create or switch one. */
export function commandContext(
  context: AgentCommandContext | undefined,
  config: { repos: RepoEntry[]; allowInPlace?: boolean },
  baseDir?: string,
): Pick<ExecutorRunInput, 'cwd' | 'permissionMode'> {
  if (!context) return {};
  const repo = resolveRepo(context.repoId, config.repos);
  if (!repo) throw new Error('This project is not available on this computer.');
  if (context.mode === 'in-place' && !config.allowInPlace)
    throw new Error(
      'This computer does not allow working directly in a checkout.',
    );
  const cwd =
    context.mode === 'in-place'
      ? repo.root
      : sessionWorktreePath(context.repoId, baseDir, context.workerId);
  if (!existsSync(cwd))
    throw new Error('Start a conversation in this workspace first.');
  return { cwd, permissionMode: 'auto' };
}
