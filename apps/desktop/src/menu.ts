import type { MenuItemConstructorOptions } from 'electron';
import { desktopCommands, type DesktopCommand } from './commands.js';

export function applicationMenu(platform: string, dispatch: (command: DesktopCommand) => void): MenuItemConstructorOptions[] {
  const command = (id: DesktopCommand): MenuItemConstructorOptions => ({
    id, ...desktopCommands[id], click: () => dispatch(id),
  });
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' as const, submenu: [
      { role: 'about' as const }, { type: 'separator' as const }, command('settings'),
      { type: 'separator' as const }, { role: 'services' as const },
      { type: 'separator' as const }, { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const },
      { type: 'separator' as const }, { role: 'quit' as const },
    ] }] : []),
    { id: 'application-file', label: 'File', submenu: [
      command('openRepository'), command('quickOpen'), command('save'),
      { type: 'separator' }, command('closeTab'), command('reopenTab'),
      ...(platform === 'darwin' ? [] : [
        { type: 'separator' as const }, command('settings'),
        { role: 'about' as const, label: 'About Lucidity' },
        { type: 'separator' as const }, { role: 'quit' as const },
      ]),
    ] },
    { id: 'application-edit', role: 'editMenu' },
    { id: 'application-view', label: 'View', submenu: [
      command('search'), command('toggleSidebar'), command('toggleInspector'), command('toggleTerminal'),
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
