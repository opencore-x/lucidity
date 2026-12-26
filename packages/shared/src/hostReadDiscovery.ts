import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const name = /^r-[a-f0-9]{8}\.sock$/;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const run = promisify(execFile);

async function assertNoMacAcl(path: string) {
  const { stdout } = await run('/bin/ls', ['-lde', path], {
    timeout: 5000, maxBuffer: 16_384, env: { ...process.env, LC_ALL: 'C' },
  });
  if (!/^[ds-][rwxStTs-]{9}[ @]/.test(stdout) || /^\s*\d+: /m.test(stdout))
    throw Error('Control path has unsupported ACL permissions');
}

async function privatePath(path: string, kind: 'root' | 'directory' | 'file' | 'socket') {
  if (process.platform !== 'darwin' || !isAbsolute(path) || resolve(path) !== path)
    throw Error('Expected a canonical macOS host read path.');
  const info = await lstat(path);
  const valid = kind === 'socket' ? info.isSocket() : kind === 'file' ? info.isFile() && info.nlink === 1 : info.isDirectory();
  if (!valid || info.uid !== process.getuid?.() || (info.mode & (kind === 'root' || kind === 'socket' ? 0o022 : 0o077)) !== 0 ||
      await realpath(path) !== path) throw Error('Unsafe host read path.');
  await assertNoMacAcl(path);
  return info;
}

async function checkDirectory(directory: string) {
  if (!['offline-reads', 'offline-writes'].some(name => join(dirname(directory), name) === directory))
    throw Error('Invalid host read directory.');
  await privatePath(dirname(directory), 'root');
  await privatePath(directory, 'directory');
}

/** The locator belongs to the installer-trusted OS account. It carries no
 * credentials and conveys no account or device authority. */
export async function discoverHostReadSocket(directory: string) {
  try {
    await checkDirectory(directory);
    const descriptor = join(directory, 'socket');
    const before = await privatePath(descriptor, 'file');
    const file = await open(descriptor, constants.O_RDONLY | constants.O_NOFOLLOW);
    let socket: string;
    try {
      const info = await file.stat();
      if (!same(before, info) || info.size !== 15) throw Error('Invalid host read locator.');
      const bytes = Buffer.alloc(16);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      socket = bytes.subarray(0, bytesRead).toString('utf8');
    } finally { await file.close(); }
    if (!name.test(socket)) throw Error('Invalid host read socket name.');
    const path = join(directory, socket);
    await privatePath(path, 'socket');
    if (!same(before, await privatePath(descriptor, 'file'))) throw Error('Host read locator changed.');
    return path;
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
}

export async function publishHostReadSocket(directory: string, socketPath: string) {
  await checkDirectory(directory);
  const socket = socketPath.slice(directory.length + 1);
  if (!name.test(socket) || join(directory, socket) !== socketPath) throw Error('Invalid host read socket name.');
  await privatePath(socketPath, 'socket');
  const descriptor = join(directory, 'socket');
  const temporary = join(directory, `socket-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await privatePath(temporary, 'file');
      await file.writeFile(socket);
      await file.sync();
    } finally { await file.close(); }
    await rename(temporary, descriptor);
  } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
}
