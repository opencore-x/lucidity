import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, realpath, rm, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { nativePreviewExtension } from './attachmentPreviewTypes.js';
import type { AttachmentSource } from './localAttachments.js';

type FileIdentity = Pick<AttachmentSource, 'path' | 'dev' | 'ino'> & { birthtimeMs?: number };
type Content = { sha256: string; size: number };

export function inside(root: string, file: string) {
  const name = process.platform === 'darwin' ? relative(root.toLowerCase(), file.toLowerCase()) : relative(root, file);
  return !name || (!isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep));
}

/** Check a canonical path and its original inode. Hash through a descriptor and reject concurrent edits. */
export async function matchingAttachmentFile(identity: FileIdentity, content: Content) {
  const { path, dev, ino, birthtimeMs } = identity;
  if (!isAbsolute(path) || content.size <= 0) return;
  const matches = (info: Awaited<ReturnType<FileHandle['stat']>>) => info.isFile() && info.nlink === 1 &&
    (!process.getuid || info.uid === process.getuid()) && info.dev === dev && info.ino === ino &&
    (birthtimeMs === undefined || info.birthtimeMs === birthtimeMs) && info.size === content.size;
  try {
    if (await realpath(path) !== path || !matches(await lstat(path))) return;
    // NONBLOCK also avoids a hang if the path is replaced with a FIFO before open.
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const start = await file.stat();
      if (!matches(start)) return;
      const hash = createHash('sha256');
      for await (const chunk of file.createReadStream({ start: 0, end: content.size - 1, autoClose: false })) hash.update(chunk);
      if (hash.digest('hex') !== content.sha256 || await realpath(path) !== path) return;
      const end = await lstat(path);
      if (matches(end) && end.ctimeMs === start.ctimeMs && end.mtimeMs === start.mtimeMs) return path;
    } finally { await file.close(); }
  } catch { /* Moved, replaced, temporarily inaccessible, or malformed. */ }
}

/** The panel gets a private, named snapshot, so it can never follow changes to an original. */
export class AttachmentQuickLook {
  private active?: { folder: string; close(): void; authorize(): void };
  private generation = 0;

  constructor(private root: string) {}

  invalidate(onlyIfUnauthorized = false) {
    if (onlyIfUnauthorized) {
      if (!this.active) return;
      try { this.active.authorize(); return; } catch { /* scope changed */ }
    }
    this.generation++;
    const active = this.active;
    this.active = undefined;
    if (active) {
      active.close();
      void rm(active.folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  async show(attachment: Content & { name: string; mediaType: string }, prepare: () => Promise<string>,
    authorize: () => void, show: (path: string) => void, close: () => void) {
    const extension = nativePreviewExtension(attachment.name, attachment.mediaType);
    if (!extension) return false;
    authorize();
    this.invalidate();
    const generation = this.generation;
    const source = await prepare();
    authorize();
    if (generation !== this.generation) return false;
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const folder = await mkdtemp(join(await realpath(this.root), 'file-'));
    try {
      const path = join(folder, 'Preview' + extension);
      await copyFile(source, path, constants.COPYFILE_EXCL);
      const { dev, ino } = await lstat(path);
      if (!await matchingAttachmentFile({ path, dev, ino }, attachment)) throw Error('The attachment could not be verified.');
      authorize();
      if (generation !== this.generation) return false;
      show(path);
      this.active = { folder, close, authorize };
      return true;
    } finally {
      if (this.active?.folder !== folder) await rm(folder, { recursive: true, force: true });
    }
  }
}
