import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WorkspaceFiles, validateEditorPath, MAX_FILE_BYTES } from './files.js';
const exec = promisify(execFile);
export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  text: string;
}
export class FileActions {
  constructor(private store: WorkspaceFiles) {}
  private async destination(id: string, relative: string) {
    validateEditorPath(relative);
    const root = await fs.realpath(this.store.get(id).path);
    const pieces = relative.split('/');
    let parent = root;
    for (const piece of pieces.slice(0, -1)) {
      parent = path.join(parent, piece);
      await fs.mkdir(parent, { recursive: true });
      parent = await fs.realpath(parent);
      const child = path.relative(root, parent);
      if (
        child === '..' ||
        child.startsWith(`..${path.sep}`) ||
        path.isAbsolute(child) ||
        child.split(path.sep).some((part) => part.toLowerCase() === '.git')
      )
        throw new Error(
          'The destination resolves outside the editable workspace.',
        );
    }
    return path.join(parent, pieces.at(-1)!);
  }
  async create(id: string, relative: string) {
    const destination = await this.destination(id, relative);
    await fs.writeFile(destination, '', { flag: 'wx', mode: 0o644 });
    return this.store.read(id, relative);
  }
  async createFolder(id: string, relative: string) {
    const destination = await this.destination(id, relative);
    await fs.mkdir(destination);
    return { path: relative };
  }
  async rename(id: string, relative: string, next: string) {
    const source = await this.store.resolve(id, relative);
    const lexical = path.join(this.store.get(id).path, relative);
    if ((await fs.lstat(lexical)).isSymbolicLink())
      throw new Error('Rename symbolic links in the terminal.');
    if (!(await fs.stat(source)).isFile())
      throw new Error('Choose a file to rename.');
    const destination = await this.destination(id, next);
    // link() fails if the destination exists; unlike rename(), it cannot replace it.
    await fs.link(source, destination);
    await fs.unlink(source);
    return this.store.read(id, next);
  }
  async remove(id: string, relative: string, expectedVersion: string) {
    const file = await this.store.read(id, relative);
    if (file.version !== expectedVersion)
      throw new Error(
        'This file changed. Review the current version before deleting it.',
      );
    const source = await this.store.resolve(id, relative);
    if (
      (
        await fs.lstat(path.join(this.store.get(id).path, relative))
      ).isSymbolicLink()
    )
      throw new Error('Delete symbolic links in the terminal.');
    const recoveryId = randomUUID();
    const dir = path.join(this.store.directory, 'recovery', recoveryId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(
      path.join(dir, 'record.json'),
      JSON.stringify({
        workspaceId: id,
        path: relative,
        version: file.version,
      }),
      { mode: 0o600 },
    );
    await fs.rename(source, path.join(dir, 'content'));
    return { recoveryId };
  }
  async restore(id: string, recoveryId: string) {
    if (!/^[a-f0-9-]{36}$/.test(recoveryId))
      throw new Error('Invalid recovery ID.');
    const dir = path.join(this.store.directory, 'recovery', recoveryId);
    const record = JSON.parse(
      await fs.readFile(path.join(dir, 'record.json'), 'utf8'),
    );
    if (record.workspaceId !== id)
      throw new Error('This deleted file belongs to another workspace.');
    const destination = await this.destination(id, record.path);
    await fs.copyFile(
      path.join(dir, 'content'),
      destination,
      fs.constants.COPYFILE_EXCL,
    );
    await fs.rm(dir, { recursive: true });
    return this.store.read(id, record.path);
  }
  async search(
    id: string,
    query: string,
  ): Promise<{ matches: SearchMatch[]; truncated: boolean }> {
    if (!query.trim()) return { matches: [], truncated: false };
    let output = '';
    let truncated = false;
    try {
      output = (
        await exec(
          'git',
          [
            'grep',
            '--null',
            '--line-number',
            '--column',
            '--untracked',
            '--exclude-standard',
            '-I',
            '-i',
            '-F',
            '-e',
            query,
          ],
          {
            cwd: this.store.get(id).path,
            maxBuffer: MAX_FILE_BYTES,
            timeout: 15_000,
          },
        )
      ).stdout;
    } catch (error) {
      const cause = error as { code?: string | number; stdout?: string };
      if (cause.code === 1) return { matches: [], truncated: false };
      if (cause.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error;
      output = cause.stdout || '';
      truncated = true;
    }
    const matches: SearchMatch[] = [];
    const pattern = /([^\0]+)\0(\d+)\0(\d+)\0([^\n]*)\n/g;
    for (const item of output.matchAll(pattern)) {
      if (matches.length === 300) {
        truncated = true;
        break;
      }
      // A grep result can name an external symlink. The editor still validates on open.
      matches.push({
        path: item[1]!,
        line: Number(item[2]),
        column: Number(item[3]),
        text: item[4]!.slice(0, 500),
      });
    }
    return { matches, truncated };
  }
}
