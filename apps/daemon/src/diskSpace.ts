import { statfs } from 'node:fs/promises';

const GB = 1024 ** 3;
export const LOW_DISK_BYTES = 5 * GB;
/** Higher than the warning line, so free space hovering around it warns once. */
const RECOVERED_DISK_BYTES = 8 * GB;
const REPEAT_MS = 24 * 60 * 60_000;

export const formatGigabytes = (bytes: number) => `${(bytes / GB).toFixed(1)} GB`;

export async function freeDiskBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return stats.bavail * stats.bsize;
}

/** A full disk reaches the user as itself, with a code that lets a saved message wait it out. */
export function diskFullError(error: unknown): { message: string; code: 'disk_full' } | undefined {
  const text = error instanceof Error ? `${(error as NodeJS.ErrnoException).code ?? ''} ${error.message}` : '';
  return /ENOSPC|database or disk is full/.test(text)
    ? { message: 'Your computer is out of disk space. Free some up and this can go through.', code: 'disk_full' }
    : undefined;
}

/** Warns when the disk runs low, and again daily while it stays low. */
export class DiskWatch {
  private notifiedAt: number | undefined;
  private alertedAt: number | undefined;

  constructor(private deps: {
    free: () => Promise<number>;
    /** A notification on the computer itself. */
    notify: (freeBytes: number) => Promise<void>;
    /** A push to the phone. False when the relay cannot be reached, so it is tried again. */
    alert: (freeBytes: number) => boolean;
    now?: () => number;
  }) {}

  async check(): Promise<void> {
    const free = await this.deps.free();
    if (free >= RECOVERED_DISK_BYTES) this.notifiedAt = this.alertedAt = undefined;
    if (free >= LOW_DISK_BYTES) return;
    const now = (this.deps.now ?? Date.now)();
    const due = (at: number | undefined) => at === undefined || now - at >= REPEAT_MS;
    if (due(this.alertedAt) && this.deps.alert(free)) this.alertedAt = now;
    if (due(this.notifiedAt)) {
      this.notifiedAt = now;
      await this.deps.notify(free);
    }
  }
}
