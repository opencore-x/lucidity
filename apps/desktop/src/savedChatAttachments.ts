import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

function inside(root: string, file: string) {
  const name = process.platform === 'darwin' ? relative(root.toLowerCase(), file.toLowerCase()) : relative(root, file);
  return !name || (!isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep));
}

/** Save dialog destinations stay in the main process, scoped to this app session. */
export class SavedChatAttachments {
  private files = new Map<string, { path: string; dev: number; ino: number }>();

  constructor(private managedRoots: string[]) {}

  async destination(path: string) {
    const parent = await realpath(dirname(path));
    const target = join(parent, basename(path));
    for (const root of this.managedRoots) {
      if (inside(root, target) || inside(await realpath(root).catch(() => root), target))
        throw new Error('Choose a folder outside Lucidity’s managed files.');
    }
    const existing = await lstat(target).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error('Choose a regular file.');
    return target;
  }

  async save(key: string, source: string | Buffer, destination: string, authorize: () => void) {
    const path = await this.destination(destination);
    const temporary = join(dirname(path), '.lucidity-save-' + randomUUID());
    try {
      authorize();
      if (typeof source === 'string') await copyFile(source, temporary, constants.COPYFILE_EXCL);
      else await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
      const { dev, ino } = await lstat(temporary);
      authorize();
      await rename(temporary, path);
      authorize();
      this.files.delete(key);
      this.files.set(key, { path, dev, ino });
      if (this.files.size > 256) this.files.delete(this.files.keys().next().value!);
    } finally { await rm(temporary, { force: true }); }
  }

  async matching(key: string, sha256: string, size: number) {
    const saved = this.files.get(key);
    if (!saved) return;
    const matches = async () => {
      const { path, dev, ino } = saved;
      if (await this.destination(path) !== path) return false;
      const info = await lstat(path);
      return (!process.getuid || info.uid === process.getuid()) && info.dev === dev && info.ino === ino && info.size === size;
    };
    try {
      if (!await matches()) return;
      const digest = createHash('sha256');
      const file = await open(saved.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const { dev, ino, size: bytes } = await file.stat();
        if (dev !== saved.dev || ino !== saved.ino || bytes !== size) return;
        for await (const chunk of file.createReadStream({ end: size - 1, autoClose: false })) digest.update(chunk);
      } finally { await file.close(); }
      if (digest.digest('hex') === sha256 && await matches() && this.files.get(key) === saved) return saved.path;
    } catch {
      // The file may have been moved, removed, or replaced.
    }
  }
}
