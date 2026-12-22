import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import {
  OFFLINE_READ_LEASE_MS, OfflineHistoryScopeSchema, OfflineReadDenied,
  type OfflineReadPeer, type OfflineReadSession,
} from '../scopedReads.js';

const identity = z.string().min(1).max(256);
const peerSchema = z.strictObject({
  accountId: identity, deviceId: identity, computerId: identity, protocol: z.number().int().positive(),
});
const scopeSchema = z.strictObject({
  settings: z.literal(true).optional(), history: OfflineHistoryScopeSchema.optional(),
}).refine(value => value.settings || value.history);
const enrollmentSchema = z.strictObject({ peer: peerSchema, binding: identity, validUntil: z.number().int().positive() });
const hexToken = /^[a-f0-9]{64}$/;
const recordSchema = enrollmentSchema.extend({
  version: z.literal(1), id: z.uuid(), digest: z.string().regex(hexToken),
  issuedAt: z.number().int().nonnegative(), expiresAt: z.number().int().positive(),
  scope: scopeSchema,
});
type Record = z.infer<typeof recordSchema>;

export type HostReadEnrollment = z.infer<typeof enrollmentSchema>;
export type HostReadScope = z.infer<typeof scopeSchema>;

const fileLimit = 16_384;
const digest = (token: string) => createHash('sha256').update(token).digest();
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function privateDirectory(directory: string) {
  await assertPrivateControlPath(dirname(directory), true, true);
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  await assertPrivateControlPath(directory, true);
}

async function readRecord(file: string) {
  try { await lstat(file); } catch (error) { if (missing(error)) return; throw error; }
  const before = await assertPrivateControlPath(file, false);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (info.dev !== before.dev || info.ino !== before.ino || info.size > fileLimit)
      throw Error('Invalid host read grant file.');
    const data = Buffer.alloc(fileLimit + 1);
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    if (bytesRead !== info.size) throw Error('Invalid host read grant file length.');
    return recordSchema.parse(JSON.parse(data.subarray(0, bytesRead).toString('utf8')));
  } finally { await handle.close(); }
}

/** Owned by the daemon holding the installation's daemon lease. There is one
 * active Desktop grant. Replacing it invalidates the preceding bearer.
 *
 * The caller supplies trusted local authority, keyed by this exact peer and
 * its verified pairing/release binding. Missing, changed or revoked state must
 * return undefined. Neither the local request nor this store establishes it.
 */
export class HostReadGrants {
  private writing: Promise<unknown> = Promise.resolve();
  private readonly file: string;

  private constructor(
    readonly directory: string,
    private active: Record | undefined,
    private readonly currentBinding: (peer: OfflineReadPeer) => string | undefined,
    private readonly now: () => number,
  ) {
    this.file = join(directory, 'grant.json');
  }

  static async open(options: {
    root: string;
    currentBinding(peer: OfflineReadPeer): string | undefined;
    now?: () => number;
  }) {
    const directory = join(options.root, 'offline-reads');
    // Directory fsync and the local UNIX transport are verified on macOS.
    if (process.platform !== 'darwin') throw Error('Host read storage is unavailable on this platform.');
    await privateDirectory(directory);
    return new HostReadGrants(directory, await readRecord(join(directory, 'grant.json')),
      options.currentBinding, options.now ?? Date.now);
  }

  private change<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writing.catch(() => {}).then(action);
    this.writing = next;
    return next;
  }

  private async syncDirectory() {
    const directory = await open(this.directory, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }

  /** This is a daemon-only call site for verified enrollment. The socket does
   * not offer issuance. The verification snapshot may expire during persistence.
   */
  issue(enrollment: HostReadEnrollment, allowed: HostReadScope) {
    const verified = enrollmentSchema.parse(enrollment);
    const scope = scopeSchema.parse(allowed);
    return this.change(async () => {
      const issuedAt = this.now();
      const expiresAt = Math.min(verified.validUntil, issuedAt + OFFLINE_READ_LEASE_MS);
      if (this.currentBinding(verified.peer) !== verified.binding || expiresAt <= issuedAt) throw new OfflineReadDenied();
      this.active = undefined;
      const token = randomBytes(32).toString('hex');
      const record = recordSchema.parse({ ...verified, version: 1, id: randomUUID(),
        digest: digest(token).toString('hex'), issuedAt, expiresAt, scope });
      await assertPrivateControlPath(this.directory, true);
      const temporary = join(this.directory, `grant-${record.id}.tmp`);
      const handle = await open(temporary, 'wx', 0o600);
      try {
        try {
          const info = await handle.stat();
          const verifiedFile = await assertPrivateControlPath(temporary, false);
          if (info.dev !== verifiedFile.dev || info.ino !== verifiedFile.ino) throw Error('Host read grant staging path changed.');
          await handle.writeFile(JSON.stringify(record));
          await handle.sync();
        } finally { await handle.close(); }
        await rename(temporary, this.file);
        await this.syncDirectory();
      } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
      if (this.currentBinding(verified.peer) !== verified.binding || this.now() >= expiresAt) throw new OfflineReadDenied();
      this.active = record;
      return { peer: verified.peer, token, expiresAt };
    });
  }

  revoke() {
    return this.change(async () => {
      this.active = undefined;
      await assertPrivateControlPath(this.directory, true);
      await unlink(this.file).catch(error => { if (!missing(error)) throw error; });
      await this.syncDirectory();
    });
  }

  session(token: unknown): OfflineReadSession | undefined {
    const record = this.active;
    if (!record || typeof token !== 'string' || !hexToken.test(token) ||
        !timingSafeEqual(digest(token), Buffer.from(record.digest, 'hex'))) return;
    const now = this.now();
    if (record.issuedAt > now || record.expiresAt <= now || record.expiresAt > record.validUntil ||
        record.expiresAt - record.issuedAt > OFFLINE_READ_LEASE_MS ||
        this.currentBinding(record.peer) !== record.binding) return;
    const peer = { ...record.peer };
    return { peer, compatible: true,
      lease: { ...peer, id: record.id, issuedAt: record.issuedAt, expiresAt: record.expiresAt, ...structuredClone(record.scope) } };
  }
}
