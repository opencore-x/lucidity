import { statfs } from 'node:fs/promises';
import type { ComputerAlert } from '@lucidity/shared';

const MB = 1024 ** 2;
const GB = 1024 * MB;
export const LOW_DISK_BYTES = 700 * MB;
/** Higher than the warning line, so free space hovering around it warns once. */
const RECOVERED_DISK_BYTES = 1.5 * GB;
const LOW_REPEAT_MS = 24 * 60 * 60_000;
const FAILURE_REPEAT_MS = 60 * 60_000;

export const formatSpace = (bytes: number) =>
  bytes < GB ? `${Math.round(bytes / MB)} MB` : `${(bytes / GB).toFixed(1)} GB`;

export async function freeDiskBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return stats.bavail * stats.bsize;
}

let failed: (() => void) | undefined;
export const onDiskFailure = (listener: (() => void) | undefined) => void (failed = listener);

/** Recognise a write that failed for lack of space, report it, and give the reason to show.
 *  The code lets a message saved on the phone wait it out. */
export function diskFailure(error: unknown): { message: string; code: 'disk_full' } | undefined {
  const text = error instanceof Error ? `${(error as NodeJS.ErrnoException).code ?? ''} ${error.message}` : String(error);
  if (!/ENOSPC|database or disk is full/.test(text)) return;
  failed?.();
  return { message: 'Your computer is out of disk space. Free some up and this can go through.', code: 'disk_full' };
}

type Kind = ComputerAlert['alert'];

/** Warns when something fails for lack of space, and before that when very little is left. */
export class DiskWatch {
  private notifiedAt: number | undefined;
  private alertedAt: number | undefined;
  private warnedAt: number | undefined;
  private failureUnsent = false;

  constructor(private deps: {
    free: () => Promise<number>;
    /** A notification on the computer itself. */
    notify: (freeBytes: number, kind: Kind) => Promise<void>;
    /** A push to the phone. False when the relay cannot be reached, so it is tried again. */
    alert: (freeBytes: number, kind: Kind) => boolean;
    now?: () => number;
  }) {}

  async check(): Promise<void> {
    const free = await this.deps.free();
    if (this.failureUnsent) this.failureUnsent = !this.deps.alert(free, 'disk_full');
    if (free >= RECOVERED_DISK_BYTES) this.notifiedAt = this.alertedAt = undefined;
    if (free >= LOW_DISK_BYTES) return;
    const now = this.now();
    const due = (at: number | undefined) => at === undefined || now - at >= LOW_REPEAT_MS;
    if (due(this.alertedAt) && this.deps.alert(free, 'disk_low')) this.alertedAt = this.warnedAt = now;
    if (due(this.notifiedAt)) {
      this.notifiedAt = this.warnedAt = now;
      await this.deps.notify(free, 'disk_low');
    }
  }

  /** A write just failed. Failures come in bursts, so one warning an hour covers them. */
  async failure(): Promise<void> {
    const now = this.now();
    if (this.warnedAt !== undefined && now - this.warnedAt < FAILURE_REPEAT_MS) return;
    this.warnedAt = this.notifiedAt = now;
    const free = await this.deps.free();
    this.failureUnsent = !this.deps.alert(free, 'disk_full');
    this.alertedAt = now;
    await this.deps.notify(free, 'disk_full');
  }

  private now() {
    return (this.deps.now ?? Date.now)();
  }
}
