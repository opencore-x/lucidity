/** Shared by native menus and renderer keyboard handling (including browser previews). */
export const desktopCommands = {
  openRepository: { label: 'Open Repository…', accelerator: 'CmdOrCtrl+O' },
  quickOpen: { label: 'Quick Open…', accelerator: 'CmdOrCtrl+P' },
  save: { label: 'Save', accelerator: 'CmdOrCtrl+S' },
  closeTab: { label: 'Close Tab', accelerator: 'CmdOrCtrl+W' },
  reopenTab: { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T' },
  nextTab: { label: 'Next Tab', accelerator: 'Control+Tab' },
  previousTab: { label: 'Previous Tab', accelerator: 'Control+Shift+Tab' },
  find: { label: 'Find…', accelerator: 'CmdOrCtrl+F' },
  search: { label: 'Search in Workspace…', accelerator: 'CmdOrCtrl+Shift+F' },
  toggleSidebar: { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B' },
  toggleInspector: { label: 'Toggle Files Panel', accelerator: 'CmdOrCtrl+Alt+B' },
  toggleTerminal: { label: 'Toggle Terminal', accelerator: 'CmdOrCtrl+`' },
  toggleAutomations: { label: 'Toggle Automations', accelerator: 'CmdOrCtrl+Shift+A' },
  toggleRequests: { label: 'Toggle Team Requests', accelerator: 'CmdOrCtrl+Shift+R' },
  settings: { label: 'Settings…', accelerator: 'CmdOrCtrl+,' },
} as const;
export type DesktopCommand = keyof typeof desktopCommands;

export function commandForKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'isComposing'>, platform: string): DesktopCommand | undefined {
  if (event.isComposing) return;
  for (const [command, { accelerator }] of Object.entries(desktopCommands)) {
    const parts = accelerator.split('+');
    const key = parts.pop()!.toLowerCase();
    const primary = parts.includes('CmdOrCtrl');
    if (event.metaKey !== (primary && platform === 'darwin') ||
        event.ctrlKey !== (parts.includes('Control') || (primary && platform !== 'darwin')) ||
        event.shiftKey !== parts.includes('Shift') || event.altKey !== parts.includes('Alt')) continue;
    // Option+letter produces a different character on macOS; retain the physical shortcut.
    const pressed = event.altKey && event.code.startsWith('Key') ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
    if (pressed === key) return command as DesktopCommand;
  }
}

/** How a shortcut is written on this platform: symbols on macOS, words joined by + elsewhere. */
export function acceleratorLabel(accelerator: string, platform: string): string {
  const mac = platform === 'darwin';
  const names: Record<string, [string, string]> = { CmdOrCtrl: ['⌘', 'Ctrl'], Control: ['⌃', 'Ctrl'], Shift: ['⇧', 'Shift'], Alt: ['⌥', 'Alt'] };
  const parts = accelerator.split('+').map(part => names[part]?.[mac ? 0 : 1] ?? part.toUpperCase());
  return parts.join(mac ? '' : '+');
}
