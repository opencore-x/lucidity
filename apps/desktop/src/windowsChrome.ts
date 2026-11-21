import type { BrowserWindow, BrowserWindowConstructorOptions, Menu } from 'electron';
import { z } from 'zod';

export const applicationMenus = [
  { id: 'file', label: 'File', key: 'f' }, { id: 'edit', label: 'Edit', key: 'e' },
  { id: 'view', label: 'View', key: 'v' }, { id: 'window', label: 'Window', key: 'w' },
] as const;

export function windowChrome(platform: string): Pick<BrowserWindowConstructorOptions, 'titleBarStyle' | 'titleBarOverlay' | 'autoHideMenuBar'> {
  return platform === 'win32'
    ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#202020', symbolColor: '#ededed', height: 36 }, autoHideMenuBar: false }
    : { titleBarStyle: platform === 'darwin' ? 'hiddenInset' : 'default' };
}

const menuRequest = z.object({ id: z.enum(['file', 'edit', 'view', 'window']), x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative() }).strict();
/** Only opens an existing native submenu; no renderer-supplied commands or labels. */
export function popupApplicationMenu(window: BrowserWindow, menu: Menu | null, input: unknown) {
  const request = menuRequest.parse(input);
  const submenu = menu?.getMenuItemById(`application-${request.id}`)?.submenu;
  if (!submenu) throw Error('Application menu unavailable.');
  const zoom = window.webContents.getZoomFactor();
  const [width, height] = window.getContentSize();
  return new Promise<void>(resolve => submenu.popup({ window,
    x: Math.min(width - 1, Math.round(request.x * zoom)),
    y: Math.min(height - 1, Math.round(request.y * zoom)), callback: resolve }));
}
