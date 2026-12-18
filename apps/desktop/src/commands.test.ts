import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceleratorLabel, commandForKey, desktopCommands } from './commands.js';
import { applicationMenu } from './menu.js';

const key = (key: string, patch = {}) => ({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...patch });

test('shortcuts use the platform modifier and leave modified typing and composition alone', () => {
  assert.equal(commandForKey(key('w', { metaKey: true }), 'darwin'), 'closeTab');
  assert.equal(commandForKey(key('w', { ctrlKey: true }), 'darwin'), undefined);
  for (const platform of ['win32', 'linux']) {
    assert.equal(commandForKey(key('w', { ctrlKey: true }), platform), 'closeTab');
    assert.equal(commandForKey(key('w', { metaKey: true }), platform), undefined);
  }
  assert.equal(commandForKey(key('p', { metaKey: true, shiftKey: true }), 'darwin'), undefined);
  assert.equal(commandForKey(key('s', { metaKey: true, isComposing: true }), 'darwin'), undefined);
  assert.equal(commandForKey(key('∫', { code: 'KeyB', metaKey: true, altKey: true }), 'darwin'), 'toggleInspector');
  assert.equal(commandForKey(key('T', { metaKey: true, shiftKey: true }), 'darwin'), 'reopenTab');
  assert.equal(commandForKey(key('Tab', { ctrlKey: true }), 'darwin'), 'nextTab');
  assert.equal(commandForKey(key('Tab', { ctrlKey: true, shiftKey: true }), 'darwin'), 'previousTab');
});

test('native Close Tab dispatches a command rather than the window-close role', () => {
  const received: string[] = [];
  for (const platform of ['darwin', 'win32', 'linux']) {
    const menus = applicationMenu(platform, command => received.push(command));
    const items = menus.flatMap(menu => Array.isArray(menu.submenu) ? menu.submenu : []);
    assert.equal(items.some(item => item.role === 'close'), false);
    const close = items.find(item => item.id === 'closeTab')!;
    assert.equal(close.accelerator, 'CmdOrCtrl+W');
    close.click?.(undefined!, undefined!, undefined!);
  }
  assert.deepEqual(received, ['closeTab', 'closeTab', 'closeTab']);
});

test('Find has a native Edit menu entry and a distinct shortcut from workspace search', () => {
  const received: string[] = [];
  for (const platform of ['darwin', 'win32', 'linux']) {
    const primary = platform === 'darwin' ? { metaKey: true } : { ctrlKey: true };
    assert.equal(commandForKey(key('f', primary), platform), 'find');
    assert.equal(commandForKey(key('F', { ...primary, shiftKey: true }), platform), 'search');
    assert.equal(commandForKey(key('f', { ...primary, isComposing: true }), platform), undefined);
    const edit = applicationMenu(platform, command => received.push(command)).find(menu => menu.role === 'editMenu');
    const items = edit?.submenu;
    assert.ok(Array.isArray(items) && items.some(item => item.role === 'copy'));
    const find = items.find(item => item.id === 'find');
    assert.equal(find?.accelerator, 'CmdOrCtrl+F');
    assert.equal(find.registerAccelerator, false);
    find.click?.(undefined!, undefined!, undefined!);
  }
  assert.deepEqual(received, ['find', 'find', 'find']);
});

test('Automations toggles with CmdOrCtrl+Shift+A without clashing', () => {
  assert.equal(commandForKey(key('A', { metaKey: true, shiftKey: true }), 'darwin'), 'toggleAutomations');
  assert.equal(commandForKey(key('A', { ctrlKey: true, shiftKey: true }), 'win32'), 'toggleAutomations');
  assert.equal(commandForKey(key('a', { metaKey: true }), 'darwin'), undefined, 'Select All stays with the edit menu');
  const accelerators = Object.values(desktopCommands).map(command => command.accelerator);
  assert.equal(new Set(accelerators).size, accelerators.length);
  const view = applicationMenu('darwin', () => {}).find(menu => menu.id === 'application-view');
  assert.ok(Array.isArray(view?.submenu) && view.submenu.some(item => item.id === 'toggleAutomations'));
  assert.equal(acceleratorLabel('CmdOrCtrl+Shift+A', 'darwin'), '⌘⇧A');
  assert.equal(acceleratorLabel('CmdOrCtrl+Shift+A', 'win32'), 'Ctrl+Shift+A');
  assert.equal(acceleratorLabel('CmdOrCtrl+Shift+A', 'linux'), 'Ctrl+Shift+A');
});

test('Team requests toggles with CmdOrCtrl+Shift+R', () => {
  assert.equal(commandForKey(key('R', { metaKey: true, shiftKey: true }), 'darwin'), 'toggleRequests');
  assert.equal(commandForKey(key('R', { ctrlKey: true, shiftKey: true }), 'linux'), 'toggleRequests');
  assert.equal(commandForKey(key('r', { metaKey: true }), 'darwin'), undefined);
  const view = applicationMenu('win32', () => {}).find(menu => menu.id === 'application-view');
  assert.ok(Array.isArray(view?.submenu) && view.submenu.some(item => item.id === 'toggleRequests'));
});

test('Check for Updates follows About in the platform menu and is disabled without enrollment', () => {
  let checks = 0;
  for (const platform of ['darwin', 'win32', 'linux']) {
    const menuFor = (check?: () => void) => applicationMenu(platform, () => {}, check)
      .find(menu => platform === 'darwin' ? menu.role === 'appMenu' : menu.id === 'application-file');
    const submenu = menuFor(() => { checks++; })?.submenu;
    assert.ok(Array.isArray(submenu));
    const about = submenu.findIndex(item => item.role === 'about');
    assert.ok(about >= 0);
    const updates = submenu[about + 1];
    assert.equal(updates?.label, 'Check for Updates…');
    assert.equal(updates.enabled, true);
    updates.click?.(undefined!, undefined!, undefined!);

    const unenrolled = menuFor()?.submenu;
    assert.ok(Array.isArray(unenrolled));
    assert.equal(unenrolled.find(item => item.id === updates.id)?.enabled, false);
  }
  assert.equal(checks, 3);
});
