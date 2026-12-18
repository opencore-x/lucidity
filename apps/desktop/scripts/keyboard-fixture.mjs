import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { applicationMenu } from '../src/menu.ts';
import { popupApplicationMenu, windowChrome } from '../src/windowsChrome.ts';
import { checkWindowsChrome } from './windows-chrome-check.mjs';
import { checkHandles } from './handle-check.mjs';
import { chatFixture } from './chat-fixture.mjs';
import { uuidv7 } from 'uuidv7';

const [root, directory, renderer = path.join(root, 'dist')] = process.argv.slice(2);
const findOnly = process.argv.includes('--find-only');
app.setPath('userData', path.join(directory, 'profile'));
app.setName('Lucidity keyboard check');
const connection = { auth: 'signed-in', account: { id: uuidv7(), name: 'Fixture' }, connected: true,
  presence: { daemonConnected: true, readOnly: false, runtime: { protocol: 1, features: [], permissions: [],
    defaults: { chat: 'claude', code: 'codex' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
    } }, computer: { id: 'fixture', name: 'Paired Mac' } } };
const identity = JSON.stringify([connection.account.id, connection.presence.computer.id]);
const workspaceId = `remote:${Buffer.from(JSON.stringify([identity, 'fixture/repo', 'checkout'])).toString('base64url')}`;
const workspace = { id: workspaceId, name: 'Fixture', path: '/fixture', repoPath: '/fixture', repoId: 'fixture/repo',
  branch: 'main', baseBranch: 'main', baseSha: '', isolated: false, provider: 'codex', permissionMode: 'auto', model: 'Fixture',
  runCommand: '', sessions: {}, messages: [], queue: [], queuePaused: false, status: 'idle', mode: 'in-place',
  toolsAvailable: true, opened: true, writable: true, canSend: true };
if (findOnly) workspace.messages = Array.from({ length: 480 }, (_, i) => ({
  id: String(i), role: i % 2 ? 'user' : 'assistant', text: `Row ${i + 1} covers the updated navigation and layout review.`,
}));
const snapshot = { version: 1, revision: 1, activeId: workspace.id, workspaces: [workspace], approvals: [] };
const files = new Map([['a.txt', 'alpha'], ['b.txt', 'bravo'], ['changes', 'a file named changes']]);
const calls = [], dispatched = [];
let window, closed = false, server;
const chat = chatFixture(connection.account.id, event => window?.webContents.send('code:event', event));
const evaluate = expression => window.webContents.executeJavaScript(expression, true);
const until = async (expression, description = expression) => {
  for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw Error(`Timed out: ${description}`);
};
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const menu = id => { const item = Menu.getApplicationMenu().getMenuItemById(id); assert.ok(item); item.click(item, window); };
const key = async (keyCode, modifiers = []) => {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await new Promise(resolve => setTimeout(resolve, 50));
};
const primary = process.platform === 'darwin' ? 'meta' : 'control';
async function checkMemoryIndicator() {
  const trigger = '.memory-indicator .popover-trigger';
  const tooltip = '.memory-indicator .popover-tooltip';
  const status = `document.querySelector('.memory-indicator [role="status"]')?.textContent`;
  const idle = 'Lucidity stores durable memory on your computer.';
  const checking = 'Checking memory…';
  const activity = (checking) => window.webContents.send('code:event', { type: 'memoryActivity', checking });
  const labelVisible = `getComputedStyle(document.querySelector('${tooltip}')).display !== 'none' && document.querySelector('${tooltip}').textContent === 'Lucidity Memory'`;
  const options = await evaluate(`Array.from(document.querySelectorAll('.window-actions button'), button => button.getAttribute('aria-label'))`);
  assert.deepEqual(options.slice(0, 2), ['Lucidity Memory', 'Automations']);
  assert.match(options[2], /Team requests/);
  assert.equal(options.includes('Main settings'), false);
  window.webContents.debugger.attach();
  const motion = value => window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });
  await motion('no-preference');
  window.show(); window.focus();
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await until('document.hasFocus()');
  const point = await evaluate(`(() => { const r = document.querySelector('${trigger}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  const movePointer = point => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  // The native window can dispatch its initial pointer position after web focus arrives.
  for (let attempt = 0; attempt < 10 && !await evaluate(labelVisible); attempt++) {
    await movePointer({ x: 500, y: 80 });
    await movePointer(point);
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await evaluate(labelVisible), true, 'memory hover label');
  for (const type of ['mousePressed', 'mouseReleased']) {
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
  await until(`${status} === ${JSON.stringify(idle)}`, 'memory opens on pointer click');
  await movePointer({ x: 500, y: 80 });
  await evaluate(`document.querySelector('.mode-more button').focus()`);
  await key('Tab');
  await until(`document.activeElement === document.querySelector('${trigger}') && ${labelVisible}`, 'memory keyboard focus label');
  await key('Space');
  await until(`${status} === ${JSON.stringify(idle)}`);
  assert.equal(await evaluate(`!!document.querySelector('.memory-indicator-shimmer')`), false, 'opening does not start a lookup');
  activity(true);
  await until(`${status} === ${JSON.stringify(checking)}`);
  await until(`document.querySelector('.memory-indicator-shimmer')?.getAnimations().length === 1`, 'lookup shimmers once');
  activity(false);
  await until(`${status} === ${JSON.stringify(idle)}`);
  await until(`document.querySelector('.memory-indicator-shimmer')?.getAnimations().length === 0`, 'shimmer ends');
  await key('Escape');
  await until(`!document.querySelector('.memory-indicator [role="dialog"]') && document.activeElement === document.querySelector('${trigger}')`);

  window.setContentSize(1000, 650);
  window.webContents.setZoomFactor(1.3);
  await until(`Math.abs(innerWidth - 1000 / 1.3) < 2`);
  try {
    await motion('reduce');
    await until('document.hasFocus()');
    await evaluate(`document.querySelector('${trigger}').focus()`);
    await key('Space');
    activity(true);
    await until(`${status} === ${JSON.stringify(checking)}`);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.memory-indicator-shimmer')).animationName`), 'none');
    activity(false);
    await until(`${status} === ${JSON.stringify(idle)}`);
    assert.equal(await evaluate(`(() => { const panel = document.querySelector('.memory-indicator [role="dialog"]');
      const r = panel.getBoundingClientRect(), text = document.createRange(); text.selectNodeContents(panel.firstElementChild);
      return r.left >= 0 && r.right <= innerWidth && text.getClientRects().length === 1; })()`), true, 'one line fits at 130% zoom');
    await key('Tab');
    await until(`!document.querySelector('.memory-indicator [role="dialog"]')`);
  } finally {
    window.webContents.debugger.detach();
    window.webContents.setZoomFactor(1);
    window.setContentSize(1280, 900);
  }
  console.log('PASS: Lucidity Memory toolbar, hover/focus, idle and checking copy, shimmer, Reduced Motion, and 130% zoom.');
}
async function checkNativeFind() {
  const input = "document.querySelector('.conversation-find input')";
  window.show(); window.focus();
  await evaluate("document.querySelector('.composer-editor').focus()");
  await window.webContents.insertText('Untouched draft');
  for (const open of [() => key('F', [primary]), () => menu('find')]) {
    await open();
    await until(`document.activeElement === ${input}`);
    await window.webContents.insertText('Row');
    await until("document.querySelector('.conversation-find-count').textContent === '1 of 480'");
    await key('Enter', ['shift']);
    await until("document.querySelector('.conversation-find-count').textContent === '480 of 480'");
    await key('Escape');
    await until(`!${input} && document.activeElement.matches('.composer-editor')`);
  }
  assert.equal(await evaluate("document.querySelector('.composer-editor').dataset.draft"), 'Untouched draft');
  await key('F', [primary, 'shift']);
  await until("document.activeElement.getAttribute('aria-label') === 'Search project contents'");
  menu('quickOpen');
  await until("document.activeElement.matches('.quick-input input')");
  await window.webContents.insertText('a.txt');
  await key('Enter');
  await until("document.activeElement.closest('.monaco-editor')");
  await key('F', [primary]);
  await until("document.activeElement.closest('.monaco-editor .find-widget')");
  assert.equal(await evaluate(`!!${input}`), false);
  await key('Escape');
  menu('find');
  await until("document.activeElement.closest('.monaco-editor .find-widget')");
  await key('Escape');
  menu('closeTab');
  await until("!!document.querySelector('.conversation-tab.active')");
  menu('toggleTerminal');
  await until("!!document.querySelector('.xterm-helper-textarea')");
  await evaluate("document.querySelector('.xterm-helper-textarea').focus()");
  await key('F', ['control']);
  assert.ok(calls.some(call => call.method === 'terminalWrite' && call.input.data === '\u0006'), 'terminal receives Ctrl+F');
  assert.equal(await evaluate(`!!${input}`), false);
  menu('toggleTerminal');
  await until("!document.querySelector('.xterm-helper-textarea')");

  if (!await evaluate("!!document.querySelector('.sidebar')")) menu('toggleSidebar');
  if (!await evaluate("!!document.querySelector('.explorer-sidebar')")) menu('toggleInspector');
  window.setContentSize(720, 760);
  window.webContents.setZoomFactor(1.2);
  await until("Math.abs(innerWidth - 600) < 2 && !!document.querySelector('.explorer-sidebar')");
  menu('find');
  await until(`document.activeElement === ${input}`);
  await window.webContents.insertText('Row');
  await until("document.querySelector('.conversation-find-count').textContent === '1 of 480'");
  const fits = await evaluate(`(() => {
    const panel = document.querySelector('.conversation-find');
    const bounds = panel.getBoundingClientRect();
    const field = ${input}.getBoundingClientRect();
    const count = panel.querySelector('.conversation-find-count').getBoundingClientRect();
    return field.width >= 90 && count.top >= field.bottom &&
      [...panel.querySelectorAll('button, .conversation-find-count')].every(node => node.getBoundingClientRect().right <= bounds.right);
  })()`);
  assert.equal(fits, true, 'Find input, count and controls fit with both sidebars open at 120% zoom');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const output = path.resolve(root, '../../.context/composer-check');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'desktop-find-native-zoom.png'), (await window.webContents.capturePage()).toPNG());
  console.log('PASS: native Find menu, shortcut, workspace search, editor routing, terminal Ctrl+F, and 120% zoom.');
}

async function run() {
  try {
    await app.whenReady();
    ipcMain.handle('code:request', (_event, method, input) => {
      calls.push({ method, input });
      if (method.startsWith('chat')) return chat.service.call(method, input);
      switch (method) {
        case 'deviceActivity': return;
        case 'repositoryInbox': return { requests: [], destinations: [], projects: [] };
        case 'repositoryPendingCount': return { pending: 0 };
        case 'conversationOverview': return { status: 'empty' };
        case 'windowState': return { fullscreen: false };
        case 'applicationMenu': return popupApplicationMenu(window, Menu.getApplicationMenu(), input);
        case 'connection': return connection;
        case 'computerSetupInfo': return { status: 'connected', computerId: connection.presence.computer.id, verifiedLocal: false, localName: 'Fixture', platform: process.platform };
        case 'appUpdateState': return { version: '0.5.0', status: { kind: 'unavailable' } };
        case 'snapshot': return snapshot;
        case 'files': return { paths: [...files.keys()], truncated: false };
        case 'changes': return { branch: 'main', head: 'fixture', files: [{ path: 'a.txt', status: 'M' }] };
        case 'read': return { path: input.path, text: files.get(input.path), version: 'v1' };
        case 'save': files.set(input.path, input.text); return { ok: true, file: { path: input.path, text: input.text, version: 'v2' } };
        case 'search': return { matches: [], truncated: false };
        case 'diff': return { path: input.path, before: 'before', after: 'after', base: 'base' };
        case 'terminalOpen': case 'terminalRead': return { output: '', generation: 'fixture', cursor: 0, running: true };
        case 'terminalWrite': case 'terminalResize': return;
        case 'noteVault': return { id: 'fixture-vault', name: 'Fixture', path: '/vault' };
        case 'noteList': return { notes: [{ path: 'Note.md', title: 'Note', modified: 1 }], folders: [], truncated: false };
        case 'noteRead': return { path: 'Note.md', text: '# Fixture', version: 'v1' };
        case 'noteSave': return { ok: true, file: { path: input.path, text: input.text, version: 'v2' } };
        case 'taskProjects': return [];
        case 'automationJobs': case 'webhookAutomations': return [];
        case 'taskList': return { tasks: [], total: 0, hasMore: false };
        default: throw Error(`Unexpected fixture operation: ${method}`);
      }
    });
    server = createServer(async (request, response) => {
      try {
        const dist = path.resolve(renderer), file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url}`);
        if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid path');
        response.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream');
        response.end(await readFile(file));
      } catch { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    window = new BrowserWindow({ width: 1280, height: 900, show: false, ...windowChrome(process.platform),
      webPreferences: { preload: path.join(root, 'dist-main/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    window.on('close', event => { closed = true; event.preventDefault(); });
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(process.platform, command => {
      dispatched.push(command); window.webContents.send('code:event', { type: 'command', command });
    })));
    if (process.platform === 'win32') window.setMenuBarVisibility(false);
    await window.loadURL(`http://127.0.0.1:${server.address().port}`);
    await until(`!!document.querySelector('.onboarding-options .option-card-emphasis')`);
    await click('.onboarding-options .option-card-emphasis');
    await until(`!!document.querySelector('.composer-editor')`);
    if (findOnly) { await checkNativeFind(); return; }
    if (process.env.LUCIDITY_WINDOWS_CHROME_ONLY) { await checkWindowsChrome({ window, root, evaluate, until, click, key, menu: Menu.getApplicationMenu() }); return; }
    if (process.env.LUCIDITY_HANDLES_ONLY) { await checkHandles({ window, chat, connection, root, evaluate, until, click, key, primary }); return; }
    await checkMemoryIndicator();
    await until(`!!document.querySelector('.file-tree') || document.body.textContent.includes('a.txt')`);
    await evaluate(`document.querySelector('.composer-editor').focus()`);
    await window.webContents.insertText('chat draft');
    const open = async name => {
      menu('quickOpen');
      await until(`document.activeElement === document.querySelector('.quick-input input') && !!document.activeElement`);
      await window.webContents.insertText(name);
      await until(`document.querySelector('.quick-input input').value === ${JSON.stringify(name)}`);
      await key('Enter');
      await until(`!document.querySelector('dialog[open]') && !!document.querySelector('.file-tab.active .tab-select')`);
      await until(`document.activeElement?.closest('.monaco-editor') !== null`, 'editor focus after opening a file');
    };
    await open('a.txt');
    await window.webContents.insertText('dirty ');
    await until(`!!document.querySelector('.file-tab.active .modified-dot')`);
    await open('b.txt');
    await key('Tab', ['control', 'shift']);
    await until(`document.querySelector('.file-tab.active').title === 'a.txt'`);
    await key('Tab', ['control']);
    await until(`document.querySelector('.file-tab.active').title === 'b.txt'`);
    await key('W', [primary]);
    await until(`document.querySelectorAll('.tab-select').length === 1`);
    assert.equal(closed, false, 'Cmd/Ctrl+W must never request window close');
    // sendInputEvent exercises renderer key handling; invoke the real native menu item separately.
    menu('closeTab');
    await until(`document.querySelectorAll('.tab-select').length === 0`);
    assert.equal(dispatched.filter(command => command === 'closeTab').length, 1, 'native Close Tab dispatches exactly once');
    menu('closeTab'); // Pinned conversation stays available; it does not quit or stop a turn.
    assert.equal(closed, false);
    assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'chat draft');
    menu('reopenTab');
    await until(`document.querySelector('.file-tab.active').title === 'a.txt' && !!document.querySelector('.file-tab.active .modified-dot')`);
    menu('save');
    await until(`!document.querySelector('.file-tab.active .modified-dot')`);
    assert.equal(files.get('a.txt'), 'dirty alpha', 'reopen and Save retain the exact unsaved buffer');
    await open('changes');
    menu('previousTab');
    await until(`document.querySelector('.file-tab.active').title === 'a.txt'`);
    menu('nextTab');
    await until(`document.querySelector('.file-tab.active').title === 'changes'`, 'file names cannot collide with pinned tabs');
    menu('quickOpen');
    await until(`!!document.querySelector('dialog[open]')`);
    menu('closeTab');
    await until(`!document.querySelector('dialog[open]')`);
    assert.equal(await evaluate(`document.querySelectorAll('.tab-select').length`), 2, 'Cmd+W dismisses a dialog before touching tabs');
    for (let attempt = 0; attempt < 2; attempt++) {
      menu('search');
      await until(`document.activeElement?.getAttribute('aria-label') === 'Search project contents'`);
      await window.webContents.insertText('needle');
      await evaluate(`document.querySelector('.composer-editor').focus()`);
    }
    await click('.mode-switcher button:nth-child(2)');
    await until(`!!document.querySelector('[aria-label="Search all tasks"]')`);
    menu('search');
    await until(`document.activeElement?.getAttribute('aria-label') === 'Search all tasks'`);
    assert.equal(await evaluate(`document.querySelectorAll('.tab-select').length`), 2, 'personal modes never close hidden Code tabs');
    window.show(); window.focus();
    await click('.mode-switcher button:nth-child(3)');
    await until(`!!document.querySelector('.chat-conversation')`); await click('.chat-conversation');
    await until(`!!document.querySelector('.chat-message')`);
    await evaluate(`document.querySelector('.chat-composer textarea').focus()`);
    await window.webContents.insertText('Native chat draft');
    await key('Enter', ['shift']);
    window.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: ['shift'] });
    await until(`document.querySelector('.chat-composer textarea').value.endsWith('\\n')`);
    assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), 'Native chat draft\n');
    await key('Enter');
    await until(`document.querySelector('.chat-history').textContent.includes('Native chat draft') && !document.querySelector('.chat-outgoing')`);
    assert.equal(chat.history.filter(row => row.content === 'Native chat draft').length, 1);
    await window.webContents.insertText('Retained native draft');
    menu('search'); await until(`document.activeElement?.getAttribute('aria-label') === 'Search conversations'`);
    await click('.chat-conversation');
    await until(`document.querySelector('.chat-composer textarea')?.value === 'Retained native draft'`);
    chat.updateInvocation(chat.waitingMessage, { status: 'running', detail: 'Working' });
    await until(`!!document.querySelector('.chat-lucid-feedback canvas')`);
    const output = path.resolve(root, '../../.context/chat-check'); await mkdir(output, { recursive: true });
    for (const [width, height, zoom, name] of [[1440, 960, 1, 'chat-native-wide'], [1000, 650, 1.3, 'chat-native-zoom']]) {
      window.setContentSize(width, height);
      await new Promise(resolve => setTimeout(resolve, 200));
      window.webContents.setZoomFactor(zoom);
      await until(`Math.abs(innerWidth - ${width / zoom}) < 2`, 'native zoom changes the CSS viewport');
      await evaluate(`document.querySelector('.chat-history').scrollTop = document.querySelector('.chat-history').scrollHeight`);
      const statusBounds = await evaluate(`(() => { const row = document.querySelector('[data-message-id="${chat.waitingMessage.id}"] + .chat-lucid-status'); const r = row.getBoundingClientRect(), s = row.previousElementSibling.getBoundingClientRect(); return { right: r.right, left: r.left, top: r.top, sourceBottom: s.bottom, sourceRight: s.right, width: innerWidth }; })()`);
      assert.ok(statusBounds.left >= 0 && statusBounds.right <= statusBounds.width && Math.abs(statusBounds.right - statusBounds.sourceRight) < 2 && statusBounds.top >= statusBounds.sourceBottom, JSON.stringify(statusBounds));
      const bounds = await evaluate(`(() => { const c=document.querySelector('.chat-composer').getBoundingClientRect(), b=document.querySelector('[aria-label="Send message"]').getBoundingClientRect(); return {right:c.right,bottom:c.bottom,sendBottom:b.bottom,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth > innerWidth}; })()`);
      assert.equal(bounds.overflow, false); assert.ok(bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1 && bounds.sendBottom <= bounds.height + 1, JSON.stringify(bounds));
      await new Promise(resolve => setTimeout(resolve, 250)); // Let the compositor present the resized, zoomed frame.
      await writeFile(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
      for (const status of ['running', 'failed']) {
        chat.updateInvocation(chat.waitingMessage, { status, detail: status === 'running' ? 'Working' : 'Lucid could not finish this turn. Send a new request to try again.' });
        await until(`document.querySelector('[data-message-id="${chat.waitingMessage.id}"] + .chat-lucid-status')?.textContent.includes(${JSON.stringify(status === 'running' ? 'Lucid is working' : 'could not finish this reply')})`);
        await evaluate(`document.querySelector('[data-message-id="${chat.waitingMessage.id}"] + .chat-lucid-status').scrollIntoView({block:'center'})`);
        await new Promise(resolve => setTimeout(resolve, 250));
        const feedback = await evaluate(`(() => { const row = document.querySelector('[data-message-id="${chat.waitingMessage.id}"] + .chat-lucid-status'); const r = row.getBoundingClientRect(), c = document.querySelector('.chat-composer').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, composerTop: c.top }; })()`);
        assert.ok(feedback.left >= 0 && feedback.right <= feedback.width && feedback.top >= 0 && feedback.bottom <= feedback.composerTop, JSON.stringify(feedback));
        await writeFile(path.join(output, `${name}-${status}.png`), (await window.webContents.capturePage()).toPNG());
      }
      chat.updateInvocation(chat.waitingMessage, { status: 'running', detail: 'Working' });
      await until(`!!document.querySelector('.chat-lucid-feedback canvas')`);
    }
    window.webContents.setZoomFactor(1);
    menu('closeTab'); await until(`!document.querySelector('.chat-thread')`);
    assert.equal(closed, false, 'native close returns from Chat without closing the window');
    await click('.mode-switcher button:first-child');
    assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'chat draft');
    assert.equal(await evaluate(`document.querySelectorAll('.tab-select').length`), 2);
    assert.equal(calls.some(call => ['confirmClose', 'stop', 'archiveWorkspace'].includes(call.method)), false);
    await checkHandles({ window, chat, connection, root, evaluate, until, click, key, primary });
    console.log('PASS: native close and tab cycling; dirty-buffer reopen/save; dialog focus/close; search focus and active-mode routing; native Chat send/newline/drafts and 100%/130% window bounds.');
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed()) console.error(await evaluate(`({focus: document.activeElement?.outerHTML?.slice(0, 300), text: document.body.innerText.slice(-1500)})`));
    process.exitCode = 1;
  } finally {
    window?.destroy(); server?.close(); app.exit(process.exitCode || 0);
  }

}
void run();
