import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { LanEnrollment, LanPair } from '@lucidity/shared/paired-lan-enrollment';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';

const record = z.strictObject({
  enrollment: LanEnrollment,
  fingerprint256: z.string().regex(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/),
});
type Record = z.infer<typeof record>;
const journal = z.strictObject({ version: z.literal(1),
  active: z.array(record).max(100), revoked: z.array(z.string().max(120)).max(4096) });
type Journal = z.infer<typeof journal>;
/** Which leases cover every conversation. Kept beside the journal, which holds what each device would
 * otherwise read, so an agent from before this can still open it. */
const broadened = z.strictObject({ version: z.literal(1), leases: z.array(z.uuid()).max(101) });
const journalFile = 'paired-lan-grants.json';
const broadenedFile = 'paired-lan-conversations.json';
const fileLimit = 4 * 1024 * 1024;
const keyFor = (pair: LanPair) => pair.generation + ':' + pair.deviceRecord;

/** A missing file is nothing saved. One that is shared, linked or oversized is refused. */
async function read(directory: string, name: string): Promise<unknown> {
  const file = join(directory, name);
  let info;
  try { info = await assertPrivateControlPath(file, false); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (!info) return;
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (stat.dev !== info.dev || stat.ino !== info.ino || stat.size > fileLimit) throw Error('Invalid LAN grant store.');
    const data = await handle.readFile('utf8');
    if (Buffer.byteLength(data) !== stat.size) throw Error('LAN grant store changed.');
    return JSON.parse(data);
  } finally { await handle.close(); }
}

export class PairedLanLeaseStore {
  private editing: Promise<unknown> = Promise.resolve();
  private failed = false;
  private readonly revoked: Set<string>;

  private constructor(private readonly directory: string, private data: Journal, private broad: Set<string>) {
    this.revoked = new Set(data.revoked);
  }

  static async open(directory: string) {
    await assertPrivateControlPath(directory, true);
    const data = await read(directory, journalFile);
    const broad = await read(directory, broadenedFile);
    return new PairedLanLeaseStore(directory, data === undefined ? { version: 1, active: [], revoked: [] } : journal.parse(data),
      new Set(broad === undefined ? [] : broadened.parse(broad).leases));
  }

  allowed(pair: LanPair) { return !this.failed && !this.revoked.has(keyFor(pair)); }
  records() {
    return this.data.active.filter(entry => this.allowed(entry.enrollment.pair));
  }
  coversConversations(leaseId: string) { return this.broad.has(leaseId); }

  private change<T>(operation: () => Promise<T>) {
    const job = this.editing.then(async () => {
      if (this.failed) throw Error('Paired LAN grant storage unavailable.');
      try { return await operation(); } catch (error) { this.failed = true; throw error; }
    });
    this.editing = job.catch(() => undefined);
    return job;
  }

  private async save(active: Record[]) {
    const next = journal.parse({ version: 1, active, revoked: [...this.revoked] });
    await this.replace(journalFile, next);
    this.data = next;
  }

  private async replace(name: string, value: unknown) {
    await assertPrivateControlPath(this.directory, true);
    const file = join(this.directory, name);
    const temporary = join(this.directory, 'lan-' + randomUUID() + '.tmp');
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        const info = await assertPrivateControlPath(temporary, false);
        const opened = await handle.stat();
        if (info.dev !== opened.dev || info.ino !== opened.ino) throw Error('LAN grant staging path changed.');
        await handle.writeFile(JSON.stringify(value));
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temporary, file);
      if (process.platform !== 'win32') {
        const directory = await open(this.directory, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
    } finally { await rm(temporary, { force: true }); }
  }

  install(value: Record, now: number, current: () => boolean, allConversations = false) {
    const entry = record.parse(value);
    const { pair, lease } = entry.enrollment;
    return this.change(async () => {
      if (!this.allowed(pair) || !current()) return false;
      const preceding = this.data.active.find(item => keyFor(item.enrollment.pair) === keyFor(pair));
      if (preceding && preceding.enrollment.lease.issuedAt >= lease.issuedAt) return false;
      const survivors = this.records().filter(item => item.enrollment.lease.expiresAt > now &&
        keyFor(item.enrollment.pair) !== keyFor(pair));
      if (survivors.length >= 100) return false;
      const broad = new Set(survivors.map(item => item.enrollment.lease.id).filter(id => this.broad.has(id)));
      if (allConversations) broad.add(lease.id);
      // Written first: if the journal then fails, all that is left is an id no lease carries.
      if (broad.size || this.broad.size) {
        await this.replace(broadenedFile, broadened.parse({ version: 1, leases: [...broad] }));
        this.broad = broad;
      }
      await this.save([...survivors, entry]);
      if (current() && this.allowed(pair)) return true;
      await this.save(this.records().filter(item => item.enrollment.lease.id !== lease.id));
      return false;
    });
  }

  /** Immediately suspend in-memory authorization, then persist the tombstone. */
  revoke(pairs: readonly LanPair[]) {
    if (!pairs.length) return Promise.resolve();
    for (const pair of pairs) this.revoked.add(keyFor(pair));
    return this.change(() => this.save(this.records()));
  }
}
