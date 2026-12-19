import { once, type EventEmitter } from 'node:events';

export const UPDATE_CHECK_INTERVAL = 15 * 60_000;

type Offer = { version: string; size?: number };
export type AppUpdateStatus =
  | { kind: 'unavailable' | 'idle' | 'checking' | 'current' | 'failed' }
  | ({ kind: 'available' | 'download-failed' } & Offer)
  | ({ kind: 'downloading'; transferred?: number; total?: number } & Offer)
  | { kind: 'ready' | 'install-failed'; version: string };

export interface AppUpdateState {
  version: string;
  status: AppUpdateStatus;
}

export interface AppUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: {
    version: string; files?: readonly { url: string; size?: number }[];
  } } | null>;
  downloadUpdate(): Promise<unknown>;
}

// The Mac ZIP handoff can finish before Squirrel stages the update. Listen first,
// including for cached downloads, and release both listeners on every exit path.
async function downloadAndStage(updater: AppUpdater, native?: EventEmitter) {
  if (!native) {
    await updater.downloadUpdate();
    return;
  }
  const wait = new AbortController();
  const prepared = once(native, 'update-downloaded', { signal: wait.signal });
  try {
    await Promise.all([prepared, Promise.resolve().then(() => updater.downloadUpdate())]);
  } finally {
    wait.abort();
  }
}

/** Installation runs on Electron's quit event, after the existing draft-save handshake. */
export class AppUpdateChecks {
  private pending?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private status: AppUpdateStatus = { kind: 'idle' };

  get state() { return this.status; }

  private publish(status: AppUpdateStatus) {
    if (this.stopped) return;
    this.status = status;
    this.changed(status);
  }

  constructor(
    private readonly updater: AppUpdater,
    private readonly failed: (error: unknown) => void,
    private readonly changed: (status: AppUpdateStatus) => void = () => {},
    private readonly native?: EventEmitter,
  ) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
  }

  start() {
    if (this.stopped || this.timer) return;
    this.timer = setInterval(() => void this.check(), UPDATE_CHECK_INTERVAL);
    this.timer.unref();
    void this.check();
  }

  check(): Promise<void> {
    if (this.pending) return this.pending;
    const previous = this.status;
    if (this.stopped || previous.kind === 'ready' || previous.kind === 'install-failed') return Promise.resolve();
    this.pending = Promise.resolve().then(async () => {
      if (this.stopped) return;
      const offered = previous.kind === 'available' || previous.kind === 'download-failed';
      if (!offered) this.publish({ kind: 'checking' });
      const result = await this.updater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        this.publish({ kind: result ? 'current' : 'unavailable' });
        return;
      }
      const { version, files } = result.updateInfo;
      // The Mac feed can also list a DMG. Only quote the actual updater package.
      const suffix = this.native ? '.zip' : '.exe';
      const packages = files?.filter(file => file.url.split(/[?#]/)[0].toLowerCase().endsWith(suffix));
      const bytes = packages?.length === 1 ? packages[0].size : undefined;
      const size = bytes !== undefined && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
      if (offered && previous.version === version && previous.size === size) return;
      this.publish({ kind: 'available', version, size });
    }).catch(error => {
      this.publish({ kind: 'failed' });
      this.failed(error);
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  download(version: string): Promise<void> {
    const offer = this.status;
    if (this.stopped || (offer.kind !== 'available' && offer.kind !== 'download-failed') ||
        offer.version !== version) return Promise.resolve();
    // electron-updater downloads its latest discovery. Recheck consent if a
    // scheduled refresh was already in flight when the button was pressed.
    if (this.pending) return this.pending.then(() => this.download(version));
    this.publish({ kind: 'downloading', version, size: offer.size });
    this.pending = downloadAndStage(this.updater, this.native).then(() => {
      this.publish({ kind: 'ready', version });
    }).catch(error => {
      this.publish({ kind: 'download-failed', version, size: offer.size });
      this.failed(error);
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  progress({ transferred, total }: { transferred: number; total: number }) {
    if (this.status.kind !== 'downloading' || !Number.isSafeInteger(total) || total <= 0 ||
        !Number.isSafeInteger(transferred) || transferred < 0 || transferred > total) return;
    this.publish({ ...this.status, transferred, total });
  }

  installationFailed() {
    if (this.status.kind === 'ready') this.publish({ kind: 'install-failed', version: this.status.version });
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
}
