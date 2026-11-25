import { constants, type Stats } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DaemonLease } from '../daemonLease.js';
import { assertPrivateControlPath, preparePrivateControlDirectory } from './privateControlPath.js';
import { parseHandoverControlDescriptor, startHandoverControl } from './handoverControl.js';

const filename = 'descriptor.json';
const limit = 2048;
const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && b.isFile() && b.nlink === 1;
async function optionalPrivateFile(path: string) {
  try { await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  await assertPrivateControlPath(path, false);
}
async function checkDirectory(directory: string) {
  if (join(dirname(directory), 'handover-control') !== directory) throw Error('Expected dedicated handover-control directory');
  await assertPrivateControlPath(dirname(directory), true, true);
  await assertPrivateControlPath(directory, true);
}
async function syncDirectory(directory: string) {
  if (process.platform === 'win32') return; // No portable directory fsync on Windows; never infer a drain receipt from this file.
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

/** Discovery is read-only. A descriptor is a secret locator, not a drain receipt:
 * the helper still needs a fresh authenticated reply from that server instance. */
export async function readHandoverControl(directory: string) {
  await checkDirectory(directory);
  const path = join(directory, filename), before = await assertPrivateControlPath(path, false);
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  try {
    const info = await file.stat();
    if (!sameFile(before, info) || info.size > limit) throw Error('Unverified private control descriptor');
    const bytes = Buffer.alloc(limit + 1), { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const after = await assertPrivateControlPath(path, false);
    if (bytesRead > limit || bytesRead !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs || !sameFile(info, after))
      throw Error('Private control descriptor changed or exceeds limit');
    let value: unknown;
    try { value = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8')); }
    catch { throw Error('Invalid private control descriptor'); }
    return parseHandoverControlDescriptor(value);
  } finally { await file.close(); }
}

/** Explicit opt-in only: production runner/service registration is not wired.
 * The installer must establish the parent trust boundary. Publisher ownership is
 * OS-released, separate from durable handover ownership; closing never cancels it.
 * Interrupted temporary files are private and are deliberately not swept here. */
export async function publishHandoverControl(directory: string, service: Parameters<typeof startHandoverControl>[0]) {
  await preparePrivateControlDirectory(directory);
  // SQLite must not open an attacker-controlled path or repair its permissions.
  for (const suffix of ['', '-journal', '-wal', '-shm'])
    await optionalPrivateFile(join(directory, `daemon-owner.sqlite${suffix}`));
  const lease = new DaemonLease(directory);
  let control: Awaited<ReturnType<typeof startHandoverControl>> | undefined;
  let published = false;
  const target = join(directory, filename), temporary = join(directory, `descriptor-${randomUUID()}.tmp`);
  async function removeOwnDescriptor() {
    if (!published || !control) return;
    const current = await readHandoverControl(directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (current?.instance === control.descriptor.instance) { await unlink(target); await syncDirectory(directory); }
  }
  try {
    await assertPrivateControlPath(join(directory, 'daemon-owner.sqlite'), false);
    await optionalPrivateFile(target);
    control = await startHandoverControl(service);
    const file = await open(temporary, 'wx', 0o600);
    try {
      // Confirm native permissions on the EMPTY file before storing any key.
      if (!sameFile(await file.stat(), await assertPrivateControlPath(temporary, false)))
        throw Error('Private descriptor staging path changed');
      await file.writeFile(JSON.stringify(control.descriptor)); await file.sync();
    } finally { await file.close(); }
    await assertPrivateControlPath(temporary, false);
    await rename(temporary, target); published = true;
    await syncDirectory(directory);
    let closing: Promise<void> | undefined;
    return {
      // Deliberately expose no descriptor/key in the publisher's public result.
      close() {
        closing ??= (async () => {
          try { await control!.close(); await removeOwnDescriptor(); }
          finally { lease.close(); }
        })();
        return closing;
      },
    };
  } catch (error) {
    try { await control?.close(); await removeOwnDescriptor(); }
    finally { lease.close(); await unlink(temporary).catch(() => {}); }
    throw error;
  }
}
