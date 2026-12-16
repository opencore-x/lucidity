import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ImagePreview } from '@lucidity/shared';
import type {
  Changes,
  FileContent,
  FileDiff,
  FileIndex,
  SaveResult,
} from './types.js';

const exec = promisify(execFile);
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const hash = (text: string | Buffer) =>
  createHash('sha256').update(text).digest('hex');
export async function git(cwd: string, args: string[]): Promise<string> {
  return (
    await exec('git', ['--literal-pathspecs', ...args], {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
  ).stdout;
}
const inside = (root: string, file: string) =>
  file !== root &&
  !path.relative(root, file).startsWith(`..${path.sep}`) &&
  path.relative(root, file) !== '..' &&
  !path.isAbsolute(path.relative(root, file));

export function validateEditorPath(relative: string): void {
  // Use a portable lexical form: Windows ADS/drive names and case-insensitive
  // Git metadata must not become a path escape when the host changes OS.
  if (!relative || relative.includes('\0') || relative.includes('\\') || relative.includes(':') || path.isAbsolute(relative) ||
    relative.split('/').some((part) => !part || part === '.' || part === '..' || part.replace(/[. ]+$/, '').toLowerCase() === '.git'))
    throw new Error('Invalid workspace path.');
}

export interface EditorWorkspace {
  path: string;
  branch: string;
  baseRef?: string;
  baseSha?: string;
  status: 'idle' | 'running' | 'needs-approval';
}

async function committedChanges(ws: EditorWorkspace, head: string): Promise<Changes['committed']> {
  const { baseSha } = ws;
  if (!baseSha || !head || baseSha === head) return;
  // Follow the fetched base across rebases and merges. Local-only worktrees
  // start at HEAD, which would now refer to the worker's own tip.
  const remote = ws.baseRef?.startsWith('origin/') ? `refs/remotes/${ws.baseRef}` : undefined;
  const mergeBase = (ref: string) => git(ws.path, ['merge-base', head, ref]);
  const revision = remote ? await mergeBase(remote).catch(() => mergeBase(baseSha)) : await mergeBase(baseSha);
  const base = revision.trim();
  if (base === head) return;
  const fields = (await git(ws.path, ['diff', '--name-status', '-z', '--find-renames', base, head, '--'])).split('\0');
  const files: Changes['files'] = [];
  for (let i = 0; fields[i];) {
    const status = fields[i++]![0]!;
    const previousPath = status === 'R' ? fields[i++] : undefined;
    files.push({ path: fields[i++]!, status, previousPath });
    if (files.length > 3000) throw new Error('Too many committed changes for the Git panel.');
  }
  return { base, files };
}
export class WorkspaceFiles {
  readonly mutations = new Set<string>();
  private fileLocks = new Map<string, Promise<unknown>>();
  constructor(readonly directory: string, private readonly lookup: (id: string) => EditorWorkspace) {}
  get(id: string): EditorWorkspace { return this.lookup(id); }
  async resolve(id: string, relative: string) {
    validateEditorPath(relative);
    const root = await fs.realpath(this.get(id).path);
    const target = await fs.realpath(path.resolve(root, relative));
    if (
      !inside(root, target) ||
      path.relative(root, target).split(path.sep).some((part) => part.toLowerCase() === '.git')
    )
      throw new Error('This file resolves outside the editable workspace.');
    return target;
  }
  async files(id: string): Promise<FileIndex> {
    const paths = (
      await git(this.get(id).path, [
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '-z',
      ])
    )
      .split('\0')
      .filter(Boolean);
    const unique = [...new Set(paths)]
      .filter((p) => !p.split('/').includes('.git'))
      .sort();
    const bounded: string[] = []; let bytes = 0;
    for (const file of unique) {
      bytes += Buffer.byteLength(file) + 4;
      if (bounded.length >= 15000 || bytes > 1024 * 1024) break;
      bounded.push(file);
    }
    // Git's ordinary file index omits empty directories. Ask Git for untracked
    // directory roots so ignored trees stay excluded, then descend with a bound.
    const directories: string[] = [], queue = [''];
    let scanned = 0;
    while (queue.length && scanned++ < 64 && bytes < 1024 * 1024 && directories.length < 1000) {
      const parent = queue.shift()!;
      const cwd = parent ? await this.resolve(id, parent) : this.get(id).path;
      const children = parent ? (await fs.readdir(cwd, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && entry.name.toLowerCase() !== '.git').map(entry => entry.name) : [];
      if (parent && !children.length) continue;
      const entries = (await git(cwd, ['ls-files', '--others', '--directory', '--exclude-standard', '-z',
        ...(parent ? ['--', ...children] : [])])).split('\0');
      for (const entry of entries) {
        if (!entry.endsWith('/')) continue;
        const directory = `${parent ? parent + '/' : ''}${entry.slice(0, -1)}`;
        validateEditorPath(directory);
        bytes += Buffer.byteLength(directory) + 4;
        if (bytes >= 1024 * 1024 || directories.length >= 1000) break;
        directories.push(directory);
        queue.push(directory);
      }
    }
    return { paths: bounded, directories, truncated: bounded.length < unique.length || queue.length > 0 || bytes >= 1024 * 1024 };
  }
  async read(id: string, relative: string): Promise<FileContent> {
    const target = await this.resolve(id, relative);
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error('Only regular files can be edited.');
    if (stat.size > MAX_FILE_BYTES)
      throw new Error('This file exceeds the 2 MB editor limit.');
    const bytes = await fs.readFile(target);
    if (bytes.includes(0))
      throw new Error('Binary files cannot be edited as text.');
    const text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { path: relative, text, version: hash(bytes) };
  }
  async imagePreview(id: string, relative: string): Promise<ImagePreview> {
    const target = await this.resolve(id, relative);
    const file = await fs.open(target, 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error('Only regular files can be previewed.');
      if (stat.size > MAX_FILE_BYTES) throw new Error('This image exceeds the 2 MB preview limit.');
      // Bound the read even if another process grows the file after stat.
      const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
      let bytesRead = 0;
      while (bytesRead < buffer.length) {
        const part = await file.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
        if (!part.bytesRead) break;
        bytesRead += part.bytesRead;
      }
      if (bytesRead > MAX_FILE_BYTES) throw new Error('This image exceeds the 2 MB preview limit.');
      const bytes = buffer.subarray(0, bytesRead);
      const mime = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg'
        : ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')) ? 'image/gif'
        : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP' ? 'image/webp'
        : undefined;
      if (!mime) throw new Error('This file is not a supported PNG, JPEG, GIF or WebP image.');
      return { path: relative, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` };
    } finally { await file.close(); }
  }
  async save(
    id: string,
    relative: string,
    text: string,
    version: string,
  ): Promise<SaveResult> {
    if (Buffer.byteLength(text) > MAX_FILE_BYTES)
      throw new Error('This file exceeds the 2 MB editor limit.');
    let key: string;
    try { key = await this.resolve(id, relative); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, disk: null };
      throw error;
    }
    const previous = this.fileLocks.get(key) ?? Promise.resolve();
    const operation = previous
      .catch(() => {})
      .then(async (): Promise<SaveResult> => {
        let disk: FileContent;
        try {
          disk = await this.read(id, relative);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return { ok: false, disk: null };
          throw error;
        }
        if (disk.version !== version) return { ok: false, disk };
        const target = await this.resolve(id, relative);
        const stat = await fs.stat(target);
        const temporary = path.join(
          path.dirname(target),
          `.lucidity-save-${randomUUID()}`,
        );
        try {
          await fs.writeFile(temporary, text, { mode: stat.mode, flag: 'wx' });
          // Check again after preparing the replacement. Serializes app writes; external
          // writers do not share this lock, so this is optimistic conflict detection.
          const latest = await this.read(id, relative);
          if (latest.version !== version) return { ok: false, disk: latest };
          await fs.rename(temporary, target);
        } finally {
          await fs.rm(temporary, { force: true });
        }
        return {
          ok: true,
          file: { path: relative, text, version: hash(text) },
        };
      });
    this.fileLocks.set(key, operation);
    try {
      return await operation;
    } finally {
      if (this.fileLocks.get(key) === operation) this.fileLocks.delete(key);
    }
  }
  async changes(id: string): Promise<Changes> {
    const ws = this.get(id);
    const raw = (
      await git(ws.path, [
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
      ])
    ).split('\0');
    const files: Changes['files'] = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item) continue;
      const status = item.slice(0, 2);
      const file = item.slice(3);
      const change: Changes['files'][number] = {
        path: file,
        status: status.trim(),
      };
      if (status.includes('R') || status.includes('C'))
        change.previousPath = raw[++i];
      files.push(change);
      if (files.length > 3000) throw new Error('Too many changed files for the Git panel. Use the terminal to review this workspace.');
    }
    const branch =
      (await git(ws.path, ['branch', '--show-current'])).trim() || 'detached';
    let head = '';
    try {
      head = (await git(ws.path, ['rev-parse', '--verify', 'HEAD'])).trim();
    } catch {
      /* Unborn HEAD. */
    }
    ws.branch = branch;
    const upstream = branch === 'detached' ? null :
      (await git(ws.path, ['for-each-ref', '--format=%(upstream:short)', `refs/heads/${branch}`])).trim() || null;
    let tracking: Pick<Changes, 'ahead' | 'behind'> = {};
    if (upstream && head) {
      try {
        const [ahead, behind] = (await git(ws.path, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).trim().split(/\s+/).map(Number);
        if (Number.isSafeInteger(ahead) && Number.isSafeInteger(behind) && ahead! >= 0 && behind! >= 0)
          tracking = { ahead, behind };
      } catch { /* The upstream can be configured but not fetched yet. Never report zero for unknown counts. */ }
    }
    const result: Changes = { branch, head, files, upstream, ...tracking };
    try {
      const committed = await committedChanges(ws, head);
      if (committed) result.committed = committed;
    } catch {
      result.committedError = 'Could not compare commits with the worktree base.';
    }
    return result;
  }
  async diff(id: string, relative: string, committed = false): Promise<FileDiff> {
    // Validate lexically even for a deleted path; don't use arbitrary Git revisions.
    validateEditorPath(relative);
    const ws = this.get(id);
    let before = '';
    let after = '';
    const snapshot = await this.changes(id);
    if (committed) {
      const change = snapshot.committed?.files.find(file => file.path === relative);
      if (!snapshot.committed || !change) throw new Error('This committed change is no longer available.');
      const { base } = snapshot.committed;
      const blob = async (revision: string, file: string) => {
        const text = await git(ws.path, ['show', `${revision}:${file}`]);
        if (text.includes('\0') || Buffer.byteLength(text) > MAX_FILE_BYTES)
          throw new Error('This diff is too large or contains binary data.');
        return text;
      };
      const before = change.status === 'A' ? '' : await blob(base, change.previousPath ?? relative);
      const after = change.status === 'D' ? '' : await blob(snapshot.head, relative);
      return { path: relative, before, after, base, committed: true };
    }
    const change = snapshot.files.find(
      (f) => f.path === relative,
    );
    try {
      before = await git(ws.path, [
        'show',
        `HEAD:${change?.previousPath || relative}`,
      ]);
    } catch (error) {
      // A missing HEAD blob is normal for untracked/added files; other Git errors
      // are surfaced by the status request that supplies this path.
      const listed = await this.changes(id);
      if (!listed.files.some((f) => f.path === relative)) throw error;
    }
    try {
      after = (await this.read(id, relative)).text;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (before.includes('\0') || before.length > MAX_FILE_BYTES)
      throw new Error('This diff is too large or contains binary data.');
    return { path: relative, before, after, base: 'HEAD' };
  }
}
