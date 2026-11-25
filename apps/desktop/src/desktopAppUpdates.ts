import { app, BrowserWindow, powerMonitor } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MacUpdater, NsisUpdater } from 'electron-updater';
import { AppUpdateChecks } from './appUpdates.js';

export function startDesktopAppUpdates(log: (event: string, details?: Record<string, unknown>) => void) {
  // Store packages are updated by Microsoft Store. Never launch an NSIS
  // replacement from a packaged Windows installation, even with a stale feed.
  if (process.platform === 'win32' && process.windowsStore) return;
  // Unpacked acceptance bundles and development sessions have no update enrollment.
  if (!app.isPackaged || !existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  const updater = process.platform === 'win32' ? new NsisUpdater()
    : process.platform === 'darwin' ? new MacUpdater() : undefined;
  if (!updater) return;
  const failed = (error: unknown) => log('app-update-error', { message: error instanceof Error ? error.message : String(error) });
  updater.on('error', failed);
  updater.on('update-downloaded', info => log('app-update-ready', { version: info.version }));
  const checks = new AppUpdateChecks(updater, failed);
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
}
