export const UPDATE_CHECK_INTERVAL = 15 * 60_000;

export type AppUpdateStatus =
  | { kind: 'unavailable' | 'idle' | 'checking' | 'current' | 'failed' | 'install-failed' }
  | { kind: 'downloading' | 'ready'; version: string };

export interface AppUpdateState {
  version: string;
  status: AppUpdateStatus;
}

export interface AppUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<{ updateInfo: { version: string }; downloadPromise?: Promise<unknown> | null } | null>;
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
    updater: AppUpdater,
    private readonly failed: (error: unknown) => void,
    private readonly changed: (status: AppUpdateStatus) => void = () => {},
    private readonly checkForUpdates = () => updater.checkForUpdates(),
  ) {
    updater.autoDownload = true;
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
    if (this.stopped) return Promise.resolve();
    if (this.pending) return this.pending;
    this.pending = Promise.resolve().then(async () => {
      if (this.stopped) return;
      if (this.state.kind !== 'ready') this.publish({ kind: 'checking' });
      const result = await this.checkForUpdates();
      if (!result?.downloadPromise) {
        if (this.state.kind !== 'ready') this.publish({ kind: result ? 'current' : 'unavailable' });
        return;
      }
      const { version } = result.updateInfo;
      if (this.state.kind !== 'ready' || this.state.version !== version) this.publish({ kind: 'downloading', version });
      await result.downloadPromise;
      this.publish({ kind: 'ready', version });
    }).catch(error => {
      if (this.state.kind !== 'ready') this.publish({ kind: 'failed' });
      this.failed(error);
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  installationFailed() {
    this.publish({ kind: 'install-failed' });
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
}
