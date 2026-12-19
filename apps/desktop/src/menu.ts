import type { MenuItemConstructorOptions } from 'electron';
import { desktopCommands, type DesktopCommand } from './commands.js';
import { desktopDisplayName } from './applicationIdentity.js';

export function applicationMenu(
  platform: string, dispatch: (command: DesktopCommand) => void, checkForUpdates?: () => void,
): MenuItemConstructorOptions[] {
  const command = (id: DesktopCommand): MenuItemConstructorOptions => ({
    id, ...desktopCommands[id], click: () => dispatch(id),
  });
  const about = { role: 'about' as const, label: 'About ' + desktopDisplayName };
  const updates: MenuItemConstructorOptions = {
    id: 'check-for-updates', label: 'Check for Updates…', enabled: !!checkForUpdates, click: checkForUpdates,
  };
  const quit = { role: 'quit' as const, label: 'Quit ' + desktopDisplayName };
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' as const, label: desktopDisplayName, submenu: [
      about, updates, { type: 'separator' as const }, command('settings'),
      { type: 'separator' as const }, { role: 'services' as const },
      { type: 'separator' as const }, { role: 'hide' as const, label: 'Hide ' + desktopDisplayName }, { role: 'hideOthers' as const }, { role: 'unhide' as const },
      { type: 'separator' as const }, quit,
    ] }] : []),
    { id: 'application-file', label: 'File', submenu: [
      command('openRepository'), command('quickOpen'), command('save'),
      { type: 'separator' }, command('closeTab'), command('reopenTab'),
      ...(platform === 'darwin' ? [] : [
        { type: 'separator' as const }, command('settings'),
        about, updates,
        { type: 'separator' as const }, quit,
      ]),
    ] },
    { id: 'application-edit', role: 'editMenu', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      ...(platform === 'darwin' ? [{ role: 'pasteAndMatchStyle' as const }, { role: 'delete' as const }] : []),
      { role: 'selectAll' }, { type: 'separator' },
      // On Windows and Linux the renderer leaves Ctrl+F available to the terminal and editor.
      { ...command('find'), registerAccelerator: false },
      ...(platform === 'darwin' ? [{ type: 'separator' as const }, { label: 'Speech', submenu: [{ role: 'startSpeaking' as const }, { role: 'stopSpeaking' as const }] }] : []),
    ] },
    { id: 'application-view', label: 'View', submenu: [
      command('search'), command('toggleSidebar'), command('toggleInspector'), command('toggleTerminal'), command('toggleAutomations'), command('toggleRequests'),
      { type: 'separator' }, { role: 'toggleDevTools' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' },
    ] },
    { id: 'application-window', role: 'windowMenu', submenu: [
      command('nextTab'), command('previousTab'),
      { type: 'separator' }, { role: 'minimize' }, { role: 'zoom' },
      ...(platform === 'darwin' ? [{ type: 'separator' as const }, { role: 'front' as const }] : []),
    ] },
  ];
}
