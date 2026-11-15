import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceFiles, git, validateEditorPath } from './files.js';
const exec = promisify(execFile);
export class GitActions {
  constructor(private store: WorkspaceFiles) {}
  private async exclusive<T>(id: string, run: () => Promise<T>): Promise<T> {
    const ws = this.store.get(id);
    if (this.store.mutations.has(id))
      throw new Error('A Git operation is already running in this workspace.');
    if (ws.status === 'running' || ws.status === 'needs-approval')
      throw new Error(
        'Wait for the agent to finish before changing Git history.',
      );
    this.store.mutations.add(id);
    try {
      return await run();
    } finally {
      this.store.mutations.delete(id);
    }
  }
  commit(id: string, message: string, files: string[]) {
    return this.exclusive(id, async () => {
      const ws = this.store.get(id);
      const changes = await this.store.changes(id);
      if (
        !files.length ||
        files.some(
          (file) => !changes.files.some((change) => change.path === file),
        )
      )
        throw new Error('Select currently changed files to commit.');
      for (const file of files) validateEditorPath(file);
      const paths = [
        ...new Set(
          files.flatMap((file) => {
            const change = changes.files.find((c) => c.path === file)!;
            return change.previousPath
              ? [change.path, change.previousPath]
              : [file];
          }),
        ),
      ];
      const indexed = new Set(
        (await git(ws.path, ['ls-files', '-z'])).split('\0'),
      );
      const stage: string[] = [];
      for (const file of paths) {
        if (indexed.has(file)) stage.push(file);
        else {
          try {
            await fs.lstat(path.join(ws.path, file));
            stage.push(file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
      }
      if (stage.length) await git(ws.path, ['add', '-A', '--', ...stage]);
      const result = await git(ws.path, [
        'commit',
        '--only',
        '-m',
        message,
        '--',
        ...paths,
      ]);
      return {
        message: result.trim(),
        head: (await git(ws.path, ['rev-parse', 'HEAD'])).trim(),
      };
    });
  }
  push(id: string) {
    return this.exclusive(id, async () => {
      const ws = this.store.get(id);
      const branch = (await this.store.changes(id)).branch;
      if (branch === 'detached')
        throw new Error('Create a branch before pushing.');
      await git(ws.path, ['push', '--set-upstream', 'origin', branch]);
      return { branch };
    });
  }
  async pullRequest(id: string, title: string, body: string, base: string) {
    return this.exclusive(id, async () => {
      const ws = this.store.get(id);
      const branch = (await this.store.changes(id)).branch;
      if (branch === 'detached' || branch === base)
        throw new Error('The task branch and base branch must be different.');
      await git(ws.path, ['check-ref-format', '--branch', base]);
      const gh = (args: string[]) =>
        exec('gh', args, {
          cwd: ws.path,
          timeout: 45_000,
          maxBuffer: 1024 * 1024,
          env: {
            ...process.env,
            GH_PROMPT_DISABLED: '1',
            GIT_TERMINAL_PROMPT: '0',
          },
        });
      // Reuse an existing PR, preserving its actual state; never label delivery as merge.
      try {
        const existing = JSON.parse(
          (await gh(['pr', 'view', branch, '--json', 'url,state'])).stdout,
        );
        if (typeof existing.url === 'string' && existing.state === 'OPEN')
          return existing as { url: string; state: string };
      } catch {
        /* Create below surfaces missing gh/auth/remote errors explicitly. */
      }
      const directory = await fs.mkdtemp(
        path.join(os.tmpdir(), 'lucidity-code-pr-'),
      );
      try {
        const bodyFile = path.join(directory, 'body.md');
        await fs.writeFile(bodyFile, body, { mode: 0o600 });
        await gh([
          'pr',
          'create',
          '--draft',
          '--base',
          base,
          '--head',
          branch,
          '--title',
          title,
          '--body-file',
          bodyFile,
        ]);
        const result = JSON.parse(
          (await gh(['pr', 'view', branch, '--json', 'url,state'])).stdout,
        );
        if (
          typeof result.url !== 'string' ||
          !['OPEN', 'CLOSED', 'MERGED'].includes(result.state)
        )
          throw new Error(
            'The pull request was created but its state could not be verified. Open GitHub to check it.',
          );
        return result as { url: string; state: string };
      } finally {
        await fs.rm(directory, { recursive: true, force: true });
      }
    });
  }
}
