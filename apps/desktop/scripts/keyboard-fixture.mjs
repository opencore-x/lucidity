import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { applicationMenu } from '../src/menu.ts';

const [root, directory] = process.argv.slice(2);
app.setPath('userData', path.join(directory, 'profile'));
app.setName('Lucidity keyboard check');
const connection = { auth: 'signed-in', account: { id: 'keyboard-fixture', name: 'Fixture' }, connected: true,
  presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture' } } };
const workspace = { id: 'fixture-main', name: 'Fixture', path: '/fixture', repoPath: '/fixture', repoId: 'fixture/repo',
  branch: 'main', baseBranch: 'main', baseSha: '', isolated: false, provider: 'codex', permissionMode: 'auto', model: 'Fixture',
  runCommand: '', sessions: {}, messages: [], queue: [], queuePaused: false, status: 'idle', mode: 'in-place',
  toolsAvailable: true, opened: true, writable: true, canSend: true };
const snapshot = { version: 1, revision: 1, activeId: workspace.id, workspaces: [workspace], approvals: [] };
const files = new Map([['a.txt', 'alpha'], ['b.txt', 'bravo'], ['changes', 'a file named changes']]);
const calls = [], dispatched = [];
let window, closed = false, server;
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
async function run() {
  try {
    await app.whenReady();
    ipcMain.handle('code:request', (_event, method, input) => {
      calls.push({ method, input });
      switch (method) {
        case 'windowState': return { fullscreen: false };
        case 'connection': return connection;
        case 'snapshot': return snapshot;
        case 'files': return { paths: [...files.keys()], truncated: false };
        case 'changes': return { branch: 'main', head: 'fixture', files: [{ path: 'a.txt', status: 'M' }] };
        case 'read': return { path: input.path, text: files.get(input.path), version: 'v1' };
        case 'save': files.set(input.path, input.text); return { ok: true, file: { path: input.path, text: input.text, version: 'v2' } };
        case 'search': return { matches: [], truncated: false };
        case 'diff': return { path: input.path, before: 'before', after: 'after', base: 'base' };
        case 'noteVault': return { id: 'fixture-vault', name: 'Fixture', path: '/vault' };
        case 'noteList': return { notes: [{ path: 'Note.md', title: 'Note', modified: 1 }], folders: [], truncated: false };
        case 'noteRead': return { path: 'Note.md', text: '# Fixture', version: 'v1' };
        case 'noteSave': return { ok: true, file: { path: input.path, text: input.text, version: 'v2' } };
        case 'taskProjects': return [];
        case 'taskList': return { tasks: [], total: 0, hasMore: false };
        default: throw Error(`Unexpected fixture operation: ${method}`);
      }
    });
    server = createServer(async (request, response) => {
      try {
        const dist = path.join(root, 'dist'), file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url}`);
        if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid path');
        response.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream');
        response.end(await readFile(file));
      } catch { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    window = new BrowserWindow({ width: 1280, height: 900, show: false,
      webPreferences: { preload: path.join(root, 'dist-main/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    window.on('close', event => { closed = true; event.preventDefault(); });
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(process.platform, command => {
      dispatched.push(command); window.webContents.send('code:event', { type: 'command', command });
    })));
    await window.loadURL(`http://127.0.0.1:${server.address().port}`);
    await until(`!!document.querySelector('.composer-editor')`);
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
    await click('.mode-switcher button:nth-child(3)');
    await until(`!!document.querySelector('.note-list-item')`);
    await click('.note-list-item');
    await until(`!!document.querySelector('.notes-document textarea')`);
    await evaluate(`document.querySelector('.notes-document textarea').focus()`);
    await window.webContents.insertText('note draft ');
    menu('save');
    await until(`document.querySelector('.notes-document').textContent.includes('Saved')`);
    assert.equal(calls.filter(call => call.method === 'noteSave').length, 1, 'Save routes only to the visible mode');
    menu('settings');
    await until(`!!document.querySelector('dialog[open]')`);
    menu('closeTab');
    await until(`!document.querySelector('dialog[open]')`);
    menu('closeTab');
    await until(`!!document.querySelector('.notes-welcome')`);
    menu('search');
    await until(`document.activeElement?.getAttribute('aria-label') === 'Search notes'`);
    await click('.mode-switcher button:nth-child(2)');
    await until(`!!document.querySelector('[aria-label="Search all tasks"]')`);
    menu('search');
    await until(`document.activeElement?.getAttribute('aria-label') === 'Search all tasks'`);
    assert.equal(await evaluate(`document.querySelectorAll('.tab-select').length`), 2, 'personal modes never close hidden Code tabs');
    assert.equal(calls.some(call => ['confirmClose', 'stop', 'archiveWorkspace'].includes(call.method)), false);
    console.log('PASS: native close and tab cycling; dirty-buffer reopen/save; dialog focus/close; search focus and active-mode routing.');
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed()) console.error(await evaluate(`({focus: document.activeElement?.outerHTML?.slice(0, 300), text: document.body.innerText.slice(-1500)})`));
    process.exitCode = 1;
  } finally {
    window?.destroy(); server?.close(); app.exit(process.exitCode || 0);
  }

}
void run();
