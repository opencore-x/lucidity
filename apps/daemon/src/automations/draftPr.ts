/**
 * Opens a draft pull request with plain Git objects. The person's checkout, index and hooks are
 * never used, and nothing is merged.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { AutomationAction, AutomationRunAction } from '@lucidity/shared';
import { GH_PATH } from '../coding/listPrs.js';
import type { ActionProposal } from './actions.js';

export type Command = (
  file: 'git' | 'gh',
  args: string[],
  options: { cwd: string; input?: string; env?: Record<string, string>; signal?: AbortSignal },
) => Promise<string>;

const run: Command = (file, args, { cwd, input, env, signal }) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args,
      { cwd, env: { ...process.env, PATH: GH_PATH, ...env }, signal, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => error
        ? reject(new Error(`${file} ${args[0]}: ${stderr.trim().split('\n').at(-1) || error.message}`))
        : resolve(stdout.trim()));
    child.stdin?.end(input ?? '');
  });

export type DraftPullRequest = (
  proposal: Extract<ActionProposal, { kind: 'draft-pr' }>,
  action: Extract<AutomationAction, { kind: 'draft-pr' }>,
  context: { branch: string; jobName: string },
  signal: AbortSignal,
) => Promise<Pick<AutomationRunAction, 'status' | 'url' | 'detail'>>;

/** Inside the approved folder, with no hidden segment, so never a workflow or Git setting. */
export function approvedPath(folder: string, file: string): string {
  const parts = file.split('/');
  if (file.includes('\\') || file.includes('\0') || parts.some((part) => !part || part.startsWith('.')))
    throw new Error(`"${file.slice(0, 80)}" is not a file inside the approved folder.`);
  return posix.join(folder, file);
}

export function createDraftPr(repoRoot: (repoId: string) => string, command: Command = run): DraftPullRequest {
  return async (proposal, action, { branch, jobName }, signal) => {
    const cwd = repoRoot(action.repoId);
    const git = (args: string[], options: { input?: string; env?: Record<string, string> } = {}) =>
      command('git', args, { cwd, signal, ...options });
    const files = proposal.files.map((file) => ({ ...file, path: approvedPath(action.folder, file.path) }));
    const existing = JSON.parse(
      await command('gh', ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'url'], { cwd, signal }),
    ) as { url: string }[];
    if (existing[0]) return { status: 'skipped', url: existing[0].url, detail: 'This run already opened it.' };
    const base = JSON.parse(
      await command('gh', ['repo', 'view', '--json', 'defaultBranchRef'], { cwd, signal }),
    ).defaultBranchRef.name as string;
    await git(['fetch', '--no-tags', 'origin', base]);
    const parent = await git(['rev-parse', 'FETCH_HEAD']);
    const scratch = await mkdtemp(join(tmpdir(), 'lucid-pr-'));
    try {
      const env = { GIT_INDEX_FILE: join(scratch, 'index') };
      await git(['read-tree', parent], { env });
      for (const file of files) {
        const blob = await git(['hash-object', '-w', '--stdin'], { input: file.content });
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${file.path}`], { env });
      }
      const tree = await git(['write-tree'], { env });
      if (tree === (await git(['rev-parse', `${parent}^{tree}`])))
        return { status: 'skipped', detail: 'The files already read that way.' };
      const commit = await git(['commit-tree', tree, '-p', parent, '-m', proposal.title]);
      // Hooks belong to the person's own work and could run anything.
      await git(['-c', `core.hooksPath=${devNull}`, 'push', 'origin', `${commit}:refs/heads/${branch}`]);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    const url = await command('gh', ['pr', 'create', '--draft', '--base', base, '--head', branch,
      '--title', proposal.title, '--body', `${proposal.body}\n\nOpened as a draft by the automation “${jobName}”. Review it before merging.`],
      { cwd, signal });
    return { status: 'done', url: url.split('\n').at(-1), detail: `Branch ${branch}` };
  };
}
