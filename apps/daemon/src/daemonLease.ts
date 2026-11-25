// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** The OS releases this lock on exit, including a crash. Never unlink its database. */
export class DaemonLease {
  readonly owner = { epoch: randomUUID(), pid: process.pid, startedAt: new Date().toISOString() };
  private db: any;

  constructor(directory: string, options: { existingOnly?: boolean } = {}) {
    if (!options.existingOnly) mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, 'daemon-owner.sqlite');
    // Replacement guards validate the trusted path before opening. Never repair
    // missing ownership files or change their permissions while proving exit.
    const existing = options.existingOnly ? lstatSync(path) : undefined;
    if (existing && (!existing.isFile() || existing.nlink !== 1)) throw Error('Unsafe existing ownership file');
    const db = new DatabaseSync(path);
    try {
      if (!options.existingOnly) chmodSync(path, 0o600);
      db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');
      if (existing) {
        const current = lstatSync(path);
        if (!current.isFile() || current.nlink !== 1 || current.dev !== existing.dev || current.ino !== existing.ino)
          throw Error('Ownership file changed while acquiring its lock');
      }
      this.db = db;
    } catch (error) {
      db.close();
      if ((error as { errcode?: number }).errcode === 5)
        throw new Error('Lucidity is already running for this configuration. Stop that daemon before starting another.');
      throw error;
    }
  }

  close(): void {
    if (!this.db) return;
    this.db.close();
    this.db = undefined;
  }
}
