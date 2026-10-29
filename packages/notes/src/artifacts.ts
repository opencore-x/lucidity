import { constants, createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, open, realpath, rm, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ARTIFACT_MAX_BYTES, ArtifactSchema, type Artifact } from '@lucidity/shared';

const mediaTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mov': 'video/quicktime',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.txt': 'text/plain',
  '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json',
};
function contained(root: string, path: string) {
  const rel = relative(root, path);
  return !!rel && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel);
}
function segment(value: string) {
  const clean = value.normalize('NFC').replace(/[\/\\\u0000-\u001f\u007f:]/g, '-').replace(/^\.+/, '').trim();
  let name = Array.from(clean).slice(0, 120).join('');
  while (Buffer.byteLength(name) > 180) name = Array.from(name).slice(0, -1).join('');
  return name || 'Untitled';
}
async function directory(root: string, parts: string[]) {
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    await mkdir(current).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Artifact folder must be a real directory inside Notes.');
  }
  return current;
}

/** Copy selected output into the connected vault. Never moves or replaces a source. */
export async function saveArtifact(root: string, source: string, options: {
  sourceRoots: string[]; project?: string; caption?: string;
}): Promise<Artifact> {
  if (!isAbsolute(source)) throw new Error('Use the absolute path of a file in the coding checkout.');
  const vault = await realpath(root);
  if (!(await stat(vault)).isDirectory()) throw new Error('Connect your existing Notes folder first.');
  const actual = await realpath(source);
  const roots = await Promise.all(options.sourceRoots.map((path) => realpath(path).catch(() => '')));
  if (!roots.some((path) => path && contained(path, actual)))
    throw new Error('Copy this output into the coding checkout before attaching it.');
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let staging: string | undefined;
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error('Only regular files can be attached.');
    if (before.size > ARTIFACT_MAX_BYTES) throw new Error('Attachments can be at most 100 MB.');
    const folder = await directory(vault, ['Artifacts', segment(options.project ?? 'Coding')]);
    staging = join(folder, '.attachment-' + randomUUID());
    const hash = createHash('sha256');
    let size = 0;
    await pipeline(
      createReadStream('', { fd: handle.fd, autoClose: false }),
      new Transform({ transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > ARTIFACT_MAX_BYTES) return callback(new Error('Attachments can be at most 100 MB.'));
        hash.update(chunk); callback(null, chunk);
      } }),
      createWriteStream(staging, { flags: 'wx', mode: 0o600 }),
    );
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || size !== after.size)
      throw new Error('The file changed while attaching it. Finish saving it and try again.');
    const id = hash.digest('hex');
    const destination = await directory(folder, [new Date().toISOString().slice(0, 10)]);
    const original = basename(source);
    const extension = extname(original);
    const name = /^\.[a-z0-9]{1,16}$/i.test(extension)
      ? segment(original.slice(0, -extension.length)) + extension
      : segment(original);
    let filename = name;
    while (true) {
      const target = join(destination, filename);
      const path = relative(vault, target).split(sep).join('/');
      const artifact = ArtifactSchema.parse({ id, path, name, size,
        mediaType: mediaTypes[extname(name).toLowerCase()] ?? 'application/octet-stream',
        ...(options.caption ? { caption: options.caption } : {}),
      });
      try {
        // Exclusive copies protect existing files, including concurrent saves and user edits.
        // Return the receipt only once all bytes have been copied.
        await copyFile(staging, target, constants.COPYFILE_EXCL);
        return artifact;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const suffix = extname(name);
        filename = name.slice(0, name.length - suffix.length) + '-' + randomUUID() + suffix;
      }
    }
  } finally {
    await handle.close();
    if (staging) await rm(staging, { force: true });
  }
}
