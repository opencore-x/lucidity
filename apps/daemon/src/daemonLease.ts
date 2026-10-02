// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** The OS releases this lock on exit, including a crash. Never unlink its database. */
export class DaemonLease {
  readonly owner = { epoch: randomUUID(), pid: process.pid, startedAt: new Date().toISOString() };
  private db: any;

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, 'daemon-owner.sqlite');
    const db = new DatabaseSync(path);
    try {
      chmodSync(path, 0o600);
      db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');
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
