import { app, BrowserWindow, autoUpdater, powerMonitor } from 'electron';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MacUpdater, NsisUpdater } from 'electron-updater';
import { AppUpdateChecks, type AppUpdateStatus } from './appUpdates.js';

export function startDesktopAppUpdates(
  log: (event: string, details?: Record<string, unknown>) => void,
  changed: (status: AppUpdateStatus) => void,
  installFailed: () => void,
) {
  // Store packages are updated by Microsoft Store. Never launch an NSIS
  // replacement from a packaged Windows installation, even with a stale feed.
  if (process.platform === 'win32' && process.windowsStore) return;
  // Unpacked acceptance bundles and development sessions have no update enrollment.
  if (!app.isPackaged || !existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  const updater = process.platform === 'win32' ? new NsisUpdater()
    : process.platform === 'darwin' ? new MacUpdater() : undefined;
  if (!updater) return;
  const failed = (error: unknown) => log('app-update-error', { message: error instanceof Error ? error.message : String(error) });
  let installing = false;
  const failedToInstall = (error: unknown) => {
    failed(error);
    if (!installing) return;
    installing = false;
    checks.installationFailed();
    installFailed();
  };
  updater.on('error', failedToInstall);
  const checks: AppUpdateChecks = new AppUpdateChecks(updater, failed, status => {
    if (status.kind === 'ready') log('app-update-ready', { version: status.version });
    changed(status);
  }, async () => {
    if (!(updater instanceof MacUpdater)) return updater.checkForUpdates();
    // The Mac download promise resolves when the zip is handed to Electron.
    // Wait for Electron to finish staging it before offering a restart.
    const wait = new AbortController();
    const prepared = once(autoUpdater, 'update-downloaded', { signal: wait.signal });
    void prepared.catch(() => {});
    try {
      const result = await updater.checkForUpdates();
      const previous = checks.state;
      if (result?.downloadPromise && !(previous.kind === 'ready' && previous.version === result.updateInfo.version)) {
        return { ...result, downloadPromise: Promise.all([result.downloadPromise, prepared]).finally(() => wait.abort()) };
      }
      wait.abort();
      return result;
    } catch (error) {
      wait.abort();
      throw error;
    }
  });
  const resume = () => { void checks.check(); };
  powerMonitor.on('resume', resume);
  // Windows may terminate the detached installer during shutdown. Keep the
  // downloaded package cached for a later ordinary close instead.
  const sessionEnd = () => { updater.autoInstallOnAppQuit = false; };
  app.on('browser-window-created', (_event, window) => window.on('query-session-end', sessionEnd));
  for (const window of BrowserWindow.getAllWindows())
    window.on('query-session-end', sessionEnd);
  app.once('will-quit', () => { checks.stop(); powerMonitor.removeListener('resume', resume); });
  checks.start();
  return {
    get status() { return checks.state; },
    check: () => checks.check(),
    install: () => {
      installing = true;
      try {
        updater.quitAndInstall();
      } catch (error) {
        failedToInstall(error);
      }
    },
  };
}
