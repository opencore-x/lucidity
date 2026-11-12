export const UPDATE_CHECK_INTERVAL = 15 * 60_000;

export interface AppUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<{ downloadPromise?: Promise<unknown> | null } | null>;
}

/** Installation runs on Electron's quit event, after the existing draft-save handshake. */
export class AppUpdateChecks {
  private pending?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;

  constructor(private readonly updater: AppUpdater, private readonly failed: (error: unknown) => void) {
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
      const result = await this.updater.checkForUpdates();
      await result?.downloadPromise;
    }).catch(this.failed).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
}
