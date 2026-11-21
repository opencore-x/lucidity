import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWindow, Menu } from 'electron';
import { popupApplicationMenu, windowChrome } from './windowsChrome.js';

test('Windows combines custom menus with native controls; other platforms retain their frames', () => {
  assert.equal(windowChrome('win32').titleBarStyle, 'hidden');
  assert.deepEqual(windowChrome('win32').titleBarOverlay, { color: '#202020', symbolColor: '#ededed', height: 36 });
  assert.deepEqual(windowChrome('darwin'), { titleBarStyle: 'hiddenInset' });
  assert.deepEqual(windowChrome('linux'), { titleBarStyle: 'default' });
});

test('menu requests allow only existing submenus and clamp zoomed coordinates to the window', async () => {
  let popup: { x: number; y: number } | undefined;
  const window = { webContents: { getZoomFactor: () => 1.5 }, getContentSize: () => [1000, 650] } as unknown as BrowserWindow;
  const menu = { getMenuItemById: (id: string) => {
    assert.equal(id, 'application-file');
    return { submenu: { popup: (options: { x: number; y: number; callback: () => void }) => { popup = options; options.callback(); } } };
  } } as unknown as Menu;
  await popupApplicationMenu(window, menu, { id: 'file', x: 10, y: 24 });
  assert.equal(popup?.x, 15); assert.equal(popup?.y, 36);
  await popupApplicationMenu(window, menu, { id: 'file', x: 2000, y: 2000 });
  assert.equal(popup?.x, 999); assert.equal(popup?.y, 649);
  for (const input of [{ id: 'quit', x: 0, y: 0 }, { id: 'file', x: NaN, y: 0 }, { id: 'file', x: -1, y: 0 }, { id: 'file', x: 0, y: 0, command: 'quit' }])
    assert.throws(() => popupApplicationMenu(window, menu, input));
  assert.throws(() => popupApplicationMenu(window, null, { id: 'file', x: 0, y: 0 }), /unavailable/);
});
