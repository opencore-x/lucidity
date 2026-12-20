/** Exercise the available production modes with account API fixtures and a temporary vault. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RemoteWorkbench } from '../src/workbench.ts';
import { chatFixture } from './chat-fixture.mjs';
import { TaskService } from '../src/taskService.ts';
import { NotesService } from '../src/notesService.ts';
import { uuidv7 } from 'uuidv7';
import { settingsFixture } from './settings-fixture.mjs';
import { checkSettings } from './settings-check.mjs';
import { checkOnboarding } from './onboarding-check.mjs';

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/personal-check', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));
const clients = new Set();
let receive;
let appUpdateState = { version: '0.5.0', status: { kind: 'unavailable' } };
let updateChecks = 0, updateRestarts = 0;
const downloads = [];
const publishUpdate = status => {
  appUpdateState = { ...appUpdateState, status };
  for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'appUpdate', state: appUpdateState })}\n\n`);
};
const checkFromUpdateMenu = () => {
  for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'appUpdateCheckRequested', state: appUpdateState })}\n\n`);
  updateChecks++;
  if (!['ready', 'downloading'].includes(appUpdateState.status.kind)) publishUpdate({ kind: 'checking' });
};
let rejectSend = false;
const daemonSetup = { state: { available: true, running: false }, starts: 0 };
const pairing = { platform: 'darwin', verifiedLocal: false, activeWork: true, switches: [], disconnects: [], switchResult: 'idle' };
function computerSetupInfo() {
  return { localName: 'NORTH-LAPTOP', platform: pairing.platform, activeWork: pairing.activeWork, sharedCredential: true,
    status: pairing.switchResult, message: pairing.message, verifiedLocal: pairing.verifiedLocal, computerId: connection.view.presence?.computer?.id };
}
const sent = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: false, readOnly: false, computer: null } },
  subscribe(listener) { receive = listener; return () => {}; },
};
let hold = false, release, historyReads = 0, showWorkspace = false;
let coldCode = false;
const emptyCode = { version: 1, workReady: false, workspaces: [], approvals: [] };
const savedConversation = ['Saved conversation.', ...Array.from({ length: 36 }, (_, index) => `Saved update ${index + 1}.`)].join('\n\n');
const settings = settingsFixture(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
  workbench.reconcile();
});
connection.client = { watchTurn() {}, unwatchTurn() {}, send(request) {
  if (rejectSend) throw Error('Fixture rejected this message');
  sent.push(request);
  receive({ type: 'frame', frame: { requestId: request.id, seq: 1, type: 'accepted' } });
  receive({ type: 'frame', frame: { requestId: request.id, seq: 2, type: 'done', text: 'Image received.' } });
}, async request(request) {
  if (['getConfig', 'setConfig', 'models'].includes(request.kind)) return settings.request(request);
  if (request.kind === 'repos') return { kind: 'repos', repos: showWorkspace ? [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }] : [] };
  if (request.kind === 'workspaces') {
    if (request.command.action === 'history') {
      historyReads++;
      if (hold) await new Promise(resolve => { release = resolve; });
      return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
        { requestId: '01900000-0000-7000-8000-000000000001', prompt: 'Earlier message', terminated: true,
          frames: [{ seq: 1, type: 'done', text: savedConversation }] },
      ] } };
    }
    return { kind: 'workspaces', snapshot: { workers: [], openedCheckouts: ['fixture/repo'] } };
  }
  throw Error(`Unexpected fixture request: ${request.kind}`);
} };
const workbench = new RemoteWorkbench(connection, event => {
  if (coldCode && event.type === 'snapshot') return;
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});
const owner = uuidv7(), projectId = uuidv7(), milestoneId = uuidv7();
const now = new Date().toISOString();
const project = { id: projectId, userId: owner, name: 'Studio', organizationId: null, key: 'STUDIO', previousKeys: [], color: '#A78BFA', description: null, aiReviewDepth: 'light', isArchived: false, visibility: 'private', userAccess: 'owner', createdAt: now, updatedAt: now };
const milestone = { id: milestoneId, userId: owner, projectId, name: 'First release', description: null, dueDate: null, createdAt: now, updatedAt: now };
const makeTask = (value = {}) => ({ id: uuidv7(), userId: owner, title: 'Sketch the landing page', projectId: null, milestoneId: null, parentTaskId: null, assigneeId: null, description: 'Keep the first version simple.', status: 'pending', priority: 500, position: null, taskNumber: 1, previousIdentifiers: [], completedAt: null, dueDate: null, reminderAt: null, recurringFrequency: null, reviewedAt: null, activeTimerStartedAt: null, totalElapsedSeconds: 0, createdAt: now, updatedAt: now, ...value });
const rows = [makeTask(), makeTask({ title: 'Review launch notes', projectId, milestoneId, taskNumber: 2 })];
const comments = [];
let failCreate = false;
const taskService = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: owner, credential: 'fixture-only' }), fetch: async (url, init) => {
  const u = new URL(url), body = init.body ? JSON.parse(init.body) : undefined, method = init.method;
  if (u.pathname === '/api/projects') return Response.json(method === 'POST' ? { ...project, id: uuidv7(), name: body.name } : [project]);
  if (u.pathname === '/api/milestones') return Response.json(method === 'POST' ? { ...milestone, id: uuidv7(), name: body.name } : [milestone]);
  if (u.pathname === '/api/search') return Response.json({ tasks: rows.filter(t => t.title.toLowerCase().includes(u.searchParams.get('q').toLowerCase())) });
  const id = u.pathname.split('/')[3], row = rows.find(t => t.id === id);
  if (u.pathname.endsWith('/comments')) {
    if (method === 'POST') comments.push({ ...body, id: body.id, taskId: id, userId: owner, source: 'user', authorKind: 'human', authorName: 'You', createdAt: now, updatedAt: now });
    return Response.json(method === 'POST' ? comments.at(-1) : comments.filter(c => c.taskId === id));
  }
  if (u.pathname.endsWith('/complete')) { row.status = body.state; return Response.json(row); }
  if (id) {
    if (method === 'PATCH') Object.assign(row, body);
    if (method === 'DELETE') { rows.splice(rows.indexOf(row), 1); return new Response(null, { status: 204 }); }
    return Response.json(row);
  }
  if (method === 'POST') {
    if (failCreate) return Response.json({ error: 'Offline fixture. Your draft is kept.' }, { status: 503 });
    const existing = rows.find(t => t.id === body.id); if (existing) return Response.json(existing);
    const task = makeTask(body); rows.push(task); return Response.json(task);
  }
  let tasks = rows.filter(t => u.searchParams.has('parent_task_id') ? t.parentTaskId === u.searchParams.get('parent_task_id') : !t.parentTaskId);
  if (u.searchParams.has('project_id')) tasks = tasks.filter(t => t.projectId === (u.searchParams.get('project_id') === 'none' ? null : u.searchParams.get('project_id')));
  if (u.searchParams.has('milestone_id')) tasks = tasks.filter(t => t.milestoneId === u.searchParams.get('milestone_id'));
  if (u.searchParams.has('open')) tasks = tasks.filter(t => t.status !== 'completed');
  if (u.searchParams.has('due_before')) tasks = tasks.filter(t => t.dueDate && t.dueDate <= u.searchParams.get('due_before'));
  const offset = Number(u.searchParams.get('offset') ?? 0);
  return Response.json({ tasks: tasks.slice(offset, offset + 100), total: tasks.length, hasMore: offset + 100 < tasks.length });
} });
const vaultRoot = await mkdtemp(path.join(output, 'vault-'));
await writeFile(path.join(vaultRoot, 'Welcome.md'), '# Welcome\n\nA quiet place for ideas.');
await mkdir(path.join(vaultRoot, 'Projects'));
await writeFile(path.join(vaultRoot, 'Projects', 'Studio.md'), '# Studio\n\nProject notes.');
const noteService = new NotesService({ directory: profile, account: () => owner, chooseDirectory: async () => vaultRoot,
  chooseImport: async () => undefined, chooseExport: async name => path.join(output, name), openAttachment: async () => {} });
await noteService.call('noteChooseVault', undefined);
const chat = chatFixture(owner, () => {});
const bridge = `const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); clients.add(response); request.on('close', () => clients.delete(response)); return; }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      if (method === 'checkAppUpdate') {
        updateChecks++;
        publishUpdate({ kind: 'checking' });
      }
      if (method === 'downloadAppUpdate') {
        downloads.push(input);
        publishUpdate({ kind: 'downloading', version: input });
      }
      if (method === 'restartForAppUpdate') updateRestarts++;
      if (method === 'switchComputer' && pairing.interruptSwitch) {
        pairing.interruptSwitch = false;
        pairing.switches.push(input.expectedComputerId);
        throw Error('Synthetic lost IPC response');
      }
      const result = method === 'appUpdateState' ? appUpdateState
        : ['checkAppUpdate', 'downloadAppUpdate', 'restartForAppUpdate'].includes(method) ? null
        : method === 'snapshot' && coldCode ? emptyCode
        : method === 'computerSetupInfo' ? computerSetupInfo()
        : method === 'switchComputer' ? (pairing.switches.push(input.expectedComputerId), computerSetupInfo())
        : method === 'disconnectComputer' ? (pairing.disconnects.push(input.expectedComputerId),
          setTimeout(() => settings.update({ computer: null, daemonConnected: false }), 200),
          { ...computerSetupInfo(), status: 'disconnected' })
        : method === 'daemonSetupState' ? daemonSetup.state : method === 'startDaemonSetup'
        ? (daemonSetup.starts++, daemonSetup.state = { available: true, running: daemonSetup.starts > 1,
          message: daemonSetup.starts === 1 ? 'This computer has not connected yet. Its pairing is saved. Try again to start the background service.' : 'Finish setup in your browser.' })
        : method === 'repositoryFolderScan' ? null : method === 'connection' ? connection.view : method === 'takeControl' ? settings.takeControl()
        : settings.methods.has(method) ? await settings.service.call(method, input)
        : method.startsWith('chat') ? await chat.service.call(method, input)
        : method.startsWith('task') ? await taskService.call(method, input) : method.startsWith('note') ? await noteService.call(method, input) : await workbench.call(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result ?? null)); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url}`);
    if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid fixture path');
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(file)];
    response.setHeader('Content-Type', type ?? 'application/octet-stream');
    const data = await readFile(file); response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: String(error) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let child, socket;
const pending = new Map(); let next = 0;
const until = async check => { for (let n = 0; n < 400; n++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 50)); } throw Error('Fixture timed out'); };
runFixture: try {
  workbench.reconcile(); await workbench.refresh();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => console.error(error));
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const text = async (selector, value) => {
    if (selector === '.composer-editor') {
      await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
      await call('Input.insertText', {text:value}); return;
    }
    await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.matches(':enabled'))`));
    return evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  };
  const button = async label => {
    const match = `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&b.getBoundingClientRect().width&&!b.matches(':disabled'))`;
    await until(() => evaluate(`(() => { const button = ${match}; if (!button) return false; button.click(); return true; })()`));
  };
  const mode = label => evaluate(`([...document.querySelectorAll('.mode-switcher button')].find(b=>b.textContent===${JSON.stringify(label)})).click()`);
  const waitFor = async selector => {
    try { await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)); }
    catch (error) { throw new Error(`Missing ${selector}. Visible text: ${await evaluate('document.body?.innerText.slice(0, 500)')}`, { cause: error }); }
  };
  const screenshot = async name => { const result = await call('Page.captureScreenshot'); await writeFile(path.join(output, `${name}.png`), Buffer.from(result.data, 'base64')); };
  const checkDisconnect = async () => {
    pairing.activeWork = true;
    await click('.mode-more .popover-trigger'); await button('Settings'); await button('Computer');
    await button('Disconnect computer'); await waitFor('.computer-disconnect[open]');
    assert.match(await evaluate(`document.querySelector('.computer-disconnect').innerText`), /Disconnect Studio Mac[\s\S]*active work[\s\S]*integrations using this shared API key keep access/);
    assert.equal(await evaluate(`document.querySelector('.computer-disconnect footer .danger-button').disabled`), true);
    await screenshot('settings-computer-disconnect-blocked');
    await button('Cancel'); assert.deepEqual(pairing.disconnects, []);
    await button('Disconnect computer'); await waitFor('.computer-disconnect[open]');
    pairing.activeWork = false;
    await button('Refresh status');
    await until(() => evaluate(`!document.querySelector('.computer-disconnect footer .danger-button')?.disabled`));
    await screenshot('settings-computer-disconnect');
    await click('.computer-disconnect footer .danger-button');
    await until(() => evaluate(`document.querySelector('.onboarding-content h2')?.textContent.trim() === 'Set up this computer'`));
    assert.deepEqual(pairing.disconnects, ['fixture-computer']);
  };
  await call('Emulation.setDeviceMetricsOverride', { width: 1480, height: 960, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin });
  await checkOnboarding({ call, evaluate, click, button, waitFor, until, screenshot, connection, settings, daemonSetup, pairing });
  if (process.argv.includes('--onboarding-only')) {
    console.log(`Onboarding acceptance passed: ${output}`);
    break runFixture;
  }
  await waitFor('.welcome');
  const leftToggle = '.editor-toolbar-actions [aria-label^="Toggle worktrees"]';
  const rightToggle = '.editor-toolbar-actions [aria-label^="Toggle files"]';
  await click(leftToggle); await until(() => evaluate(`!document.querySelector('.sidebar')`));
  await click(leftToggle); await waitFor('.sidebar');
  showWorkspace = true; await workbench.refresh(); await waitFor('.composer-editor');
  for (const [name, value] of [['prefers-contrast', 'more'], ['prefers-reduced-transparency', 'reduce']]) {
    await call('Emulation.setEmulatedMedia', { features: [{ name, value }] });
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.composer-input')).backdropFilter"), 'none');
    await screenshot('code-' + name);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.composer-input')).backgroundImage"), 'none');
  }
  await call('Emulation.setEmulatedMedia', { features: [] });
  await text('.composer-editor', 'Keep this Code draft');
  await until(() => evaluate(`document.body.innerText.includes('Saved conversation.') &&
    localStorage.getItem('desktop-code-cache:["fixture","fixture-computer"]')?.includes('Saved conversation.')`));
  await evaluate(`document.querySelector('.chat-panel .messages').scrollTop = 260`);
  await until(() => evaluate(`document.querySelector('.chat-jump') &&
    JSON.parse(localStorage.getItem('desktop-code-cache:["fixture","fixture-computer"]:scroll'))?.top === 260`));
  connection.view.connected = false; settings.update({ daemonConnected: false });
  assert.equal(await evaluate(`document.querySelector('.computer-reconnecting').textContent`), '', 'brief interruptions stay quiet');
  await until(() => evaluate(`document.querySelector('.computer-reconnecting')?.textContent === 'Reconnecting…'`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
  assert.equal(await evaluate(`document.body.innerText.includes('Saved conversation.')`), true);
  assert.ok(await evaluate(`Math.abs(document.querySelector('.chat-panel .messages').scrollTop - 260) < 3`));
  await screenshot('code-interrupted');
  coldCode = true;
  await call('Page.reload'); await waitFor('.composer-editor');
  await until(() => evaluate(`document.querySelector('.computer-reconnecting')?.textContent === 'Reconnecting…'`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
  assert.equal(await evaluate(`document.body.innerText.includes('Saved conversation.')`), true);
  assert.equal(await evaluate(`document.querySelector('.send-button')?.disabled`), true);
  assert.ok(await evaluate(`Math.abs(document.querySelector('.chat-panel .messages').scrollTop - 260) < 3`));
  await screenshot('code-offline-launch');
  coldCode = false;
  connection.view.connected = true; settings.update({ daemonConnected: true });
  await until(() => evaluate(`!document.querySelector('.computer-reconnecting')?.textContent`));
  assert.equal(sent.length, 0, 'reconnection does not send a saved draft');
  if (process.argv.includes('--computer-setup-only')) {
    await checkDisconnect();
    console.log(`Computer setup acceptance passed: ${output}`);
    break runFixture;
  }

  await click('.mode-more .popover-trigger');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.mode-menu-item')].map(item => item.textContent.trim())`), ['Settings']);
  await click('.mode-more .popover-trigger');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.mode-switcher button')].map(button => button.querySelector('span').textContent)`), ['Code', 'Tasks', 'Chat']);
  assert.equal(await evaluate(`!!document.querySelector('.titlebar .brand')`), false);
  await mode('Tasks'); await waitFor('.task-row');
  await button('New task');
  failCreate = true; await text('[aria-label="New task"]', 'Plan the first release'); await button('Add');
  await until(() => evaluate(`document.querySelector('.personal-error')?.textContent.includes('Offline fixture')`));
  assert.equal(await evaluate(`document.querySelector('[aria-label="New task"]').value`), 'Plan the first release');
  failCreate = false; await button('Add'); await waitFor('[aria-label="Task title"]');
  assert.equal(rows.filter(t => t.title === 'Plan the first release').length, 1);
  await text('[aria-label="Task title"]', 'Plan the desktop release'); await button('Save changes');
  await until(() => rows.some(t => t.title === 'Plan the desktop release'));
  await text('[aria-label="New subtask"]', 'Write acceptance notes'); await evaluate(`document.querySelector('[aria-label="New subtask"]').form.requestSubmit()`);
  await until(() => rows.some(t => t.parentTaskId && t.title === 'Write acceptance notes'));
  await text('[aria-label="New comment"]', 'Keep the scope to three modes.'); await button('Post comment'); await until(() => comments.length === 1);
  await screenshot('tasks');
  await mode('Code'); assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
  await evaluate(`localStorage.setItem('desktop-mode:fixture', 'notes')`);
  await call('Page.reload'); await waitFor('.mode-switcher');
  assert.equal(await evaluate(`document.querySelector('.mode-switcher button[aria-pressed=true]').textContent`), 'Code', 'saved Notes mode falls back to Code');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Notes workspace"]')`), false);
  await mode('Tasks'); await waitFor('.task-row');
  await text('[aria-label="Search all tasks"]', 'Plan the desktop');
  await until(() => evaluate(`document.querySelectorAll('.task-row').length===1 && document.querySelector('.task-row').textContent.includes('Plan the desktop')`));
  await click('.task-row-body'); await waitFor('[aria-label="Task title"]'); await button('Complete task');
  await until(() => rows.some(t => t.title === 'Plan the desktop release' && t.status === 'completed'));
  await click('[aria-label="Close task"]');
  await checkSettings({ fixture: settings, evaluate, click, text, button, waitFor, until, screenshot, call });
  await call('Emulation.setDeviceMetricsOverride', { width: 1480, height: 960, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.body.style.zoom = ''`);
  await click('.mode-more .popover-trigger'); await button('Settings'); await button('Computer');
  const updateRow = '.update-setting';
  const rowStatus = `${updateRow} [role=status]`;
  const textIs = (selector, value) => until(() => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent === ${JSON.stringify(value)}`));
  await textIs(rowStatus, 'Updates come with the installed app.');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(updateRow)}).querySelector('button').disabled`), true);
  publishUpdate({ kind: 'idle' });
  await button('Check for Updates');
  await textIs(rowStatus, 'Checking for updates…'); assert.equal(updateChecks, 1);
  publishUpdate({ kind: 'failed' });
  await textIs(rowStatus, "Couldn’t check for updates.");
  await button('Retry'); await textIs(rowStatus, 'Checking for updates…');
  const offer = { kind: 'available', version: '0.6.0', size: 142_000_000 };
  publishUpdate(offer);
  await textIs(rowStatus, 'Version 0.6.0  ·  142 MB');
  assert.deepEqual(downloads, []);
  assert.equal(await evaluate("document.querySelector('.update-card, .app-update-status')"), null);
  await screenshot('software-update-settings-download');
  await button('Download');
  await textIs(rowStatus, 'Downloading 0.6.0…');
  assert.deepEqual(downloads, ['0.6.0']);
  publishUpdate({ kind: 'ready', version: '0.6.0' });
  await textIs(rowStatus, 'Version 0.6.0 installs when you quit Lucidity Build.');
  assert.equal(await evaluate("document.querySelector('.update-card, .app-update-status')"), null);
  assert.equal(await evaluate("document.querySelectorAll('.update-setting button').length"), 1);
  await screenshot('software-update-settings');
  await click('.settings-back'); await until(() => evaluate("!document.querySelector('.settings-page')"));

  await mode('Code');
  if (!await evaluate("Boolean(document.querySelector('.explorer-sidebar'))")) await click(rightToggle);
  const readyNotice = '.notification-stack-in-sidebar .app-update-ready';
  await waitFor(readyNotice);
  assert.match(await evaluate(`document.querySelector('${readyNotice}').innerText`), /Ready to install\s+Version 0\.6\.0 installs when you quit/);
  await screenshot('software-update-ready-sidebar');
  await button('Later');
  publishUpdate({ kind: 'ready', version: '0.6.0' });
  await mode('Tasks'); await mode('Code');
  assert.equal(await evaluate("document.querySelector('.app-update-ready, .app-update-status, .software-update-dialog')"), null);
  assert.equal(updateRestarts, 0);
  checkFromUpdateMenu(); await waitFor(readyNotice);
  await button('Later');
  const manualStatus = '.app-update-status [role=status]';
  publishUpdate({ kind: 'current' });
  checkFromUpdateMenu();
  await textIs(manualStatus, 'Checking for updates…');
  publishUpdate({ kind: 'failed' });
  await textIs(manualStatus, 'Couldn’t check for updates.');
  const checksBeforeRetry = updateChecks;
  await button('Retry'); await textIs(manualStatus, 'Checking for updates…');
  assert.equal(updateChecks, checksBeforeRetry + 1);
  publishUpdate({ kind: 'current' }); await textIs(manualStatus, 'You’re up to date (0.5.0).');
  await click('[aria-label="Dismiss update status"]');
  await until(() => evaluate("!document.querySelector('.app-update-status')"));

  const nextOffer = { ...offer, version: '0.7.0' };
  const available = '.notification-stack-in-sidebar .app-update-available';
  publishUpdate(nextOffer); await waitFor(available);
  await screenshot('software-update-available');
  await click(rightToggle);
  await until(() => evaluate("!!document.querySelector('.notification-stack:not(.notification-stack-in-sidebar) .app-update-available')"));
  assert.ok(await evaluate("document.querySelector('.app-update-available').getBoundingClientRect().bottom < document.querySelector('.composer-editor').getBoundingClientRect().top"));
  await click(rightToggle); await waitFor(available);
  await button('Later');
  publishUpdate(nextOffer);
  await until(() => evaluate("!document.querySelector('.update-card')"));
  assert.deepEqual(downloads, ['0.6.0'], 'Later never starts the download');
  checkFromUpdateMenu(); publishUpdate(nextOffer); await waitFor(available);
  await button('Download'); await textIs(manualStatus, 'Downloading 0.7.0…');
  assert.equal(await evaluate("document.querySelector('.app-update-status progress')"), null);
  publishUpdate({ kind: 'downloading', version: nextOffer.version, transferred: 89_000_000, total: nextOffer.size });
  await textIs('.update-progress span', '62%');
  await screenshot('software-update-manual-download');
  await button('Hide'); await until(() => evaluate("!document.querySelector('.app-update-status')"));
  publishUpdate({ ...nextOffer, kind: 'download-failed' });
  await textIs(manualStatus, 'Couldn’t download 0.7.0.');
  await screenshot('software-update-retry');
  await button('Retry'); await textIs(manualStatus, 'Downloading 0.7.0…');
  assert.deepEqual(downloads, ['0.6.0', '0.7.0', '0.7.0']);
  assert.equal(await evaluate("document.querySelector('dialog[open], .app-update-ready')"), null);
  await button('Hide');
  // A narrower layout viewport models native page zoom without scaling the workbench past its viewport height.
  await call('Emulation.setDeviceMetricsOverride', { width: 770, height: 500, deviceScaleFactor: 1.3, mobile: false });
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  publishUpdate({ kind: 'ready', version: '0.7.0' });
  await waitFor(readyNotice);
  assert.equal(await evaluate(`document.activeElement.matches('.composer-editor')`), true);
  await screenshot('software-update-ready-sidebar-narrow');
  const noticeLayout = await evaluate(`(() => {
    const notice = document.querySelector('${readyNotice}'), bounds = notice.getBoundingClientRect();
    return { viewport: [innerWidth, innerHeight], bounds: bounds.toJSON(),
      actions: [...notice.querySelectorAll('button')].map(button => button.getBoundingClientRect().toJSON()) };
  })()`);
  const { bounds, viewport, actions } = noticeLayout;
  assert.ok(bounds.right <= viewport[0] && bounds.bottom <= viewport[1] &&
    actions.every(action => action.left >= bounds.left && action.right <= bounds.right && action.bottom <= bounds.bottom),
  `Ready notice and actions fit at higher zoom: ${JSON.stringify(noticeLayout)}`);
  await button('Restart to update'); await until(() => updateRestarts === 1);
  publishUpdate({ kind: 'install-failed', version: nextOffer.version });
  await textIs(manualStatus, "Couldn’t restart to update.");
  await click('[aria-label="Dismiss update status"]');
  publishUpdate({ kind: 'current' });
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');

  for (const [width, height, zoom] of [[1480, 960, 1], [1000, 650, 1.3]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await evaluate(`document.body.style.zoom = ${zoom}`);
    for (const name of ['Code', 'Tasks']) {
      await mode(name);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 30, y: height - 30 });
      const selectedStyle = () => evaluate(`(() => { const button = document.querySelector('.mode-switcher button[aria-pressed=true]'), style = getComputedStyle(button), rect = button.getBoundingClientRect(); return { background: style.backgroundColor, color: style.color, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; })()`);
      const beforeHover = await selectedStyle();
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: beforeHover.x, y: beforeHover.y });
      assert.equal(await evaluate(`document.querySelector('.mode-switcher button[aria-pressed=true]').matches(':hover')`), true);
      const hovered = await selectedStyle();
      assert.equal(hovered.background, beforeHover.background, `${name} keeps its selected background on hover at ${zoom * 100}%`);
      assert.equal(hovered.color, beforeHover.color, `${name} keeps its selected text on hover`);
      const bounds = await evaluate(`(() => { const m=document.querySelector('.mode-navigation').getBoundingClientRect(), a=document.querySelector('.window-actions').getBoundingClientRect(); return {left:m.left,right:m.right, actions:a.left, width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth}; })()`);
      assert.ok(bounds.left >= 85 * zoom, 'native traffic lights have clearance'); assert.ok(bounds.right < bounds.actions, 'mode tabs do not overlap account controls'); assert.equal(bounds.overflow, false);
      if (name === 'Code') {
        const more = '.mode-more .popover-trigger';
        const key = async (key, code, windowsVirtualKeyCode) => {
          for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) });
        };
        await evaluate(`document.querySelector(${JSON.stringify(more)}).focus()`);
        assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(more)})`), true);
        await key('Enter', 'Enter', 13); await waitFor('.mode-more .popover-content');
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(more)}).getAttribute('aria-expanded')`), 'true');
        await screenshot(`more-menu-${width}-${zoom}`);
        await key('Escape', 'Escape', 27);
        assert.equal(await evaluate(`document.querySelector('.mode-more .popover-content') === null && document.activeElement === document.querySelector(${JSON.stringify(more)})`), true);
        await key('Enter', 'Enter', 13); await key('Tab', 'Tab', 9);
        assert.equal(await evaluate(`document.activeElement.classList.contains('mode-menu-item')`), true);
        await key('Enter', 'Enter', 13); await waitFor('.settings-page[open]');
        assert.equal(await evaluate(`document.querySelector('.mode-more .popover-content') === null`), true);
        const choose = (selector, value) => evaluate(`(() => { const select = document.querySelector(${JSON.stringify(selector)}); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        const auroraState = () => evaluate(`[...document.querySelectorAll('[id^="aurora-"][role="switch"]')].map(input => input.checked)`);
        if (!await evaluate(`localStorage.getItem('lucidity.code-auroras.v1')`)) {
          assert.deepEqual(await auroraState(), [false, true, true], 'work aurora defaults off; creation and removal default on');
          for (const variant of ['work', 'create', 'archive']) await click(`#aurora-${variant}`);
        }
        assert.deepEqual(await auroraState(), [true, false, false], 'each aurora can be configured independently');
        await choose('#interface-font', 'dm-sans');
        await evaluate(`document.fonts.load('14px "DM Sans"')`);
        await evaluate(`document.fonts.load('italic 14px "DM Sans"')`);
        assert.match(await evaluate(`getComputedStyle(document.querySelector('.font-preview')).fontFamily`), /DM Sans/);
        assert.match(await evaluate(`getComputedStyle(document.querySelector('.mode-switcher button')).fontFamily`), /DM Sans/);
        assert.match(await evaluate(`getComputedStyle(document.querySelector('.settings-code-preview code')).fontFamily`), /Geist Mono/);
        assert.equal(await evaluate(`document.fonts.check('italic 14px "DM Sans"')`), true);
        await choose('#code-theme', 'dracula');
        assert.equal(await evaluate(`localStorage.getItem('lucidity.code-theme.v1')`), 'dracula');
        const settingsBounds = await evaluate(`(() => { const r = document.querySelector('.settings-page').getBoundingClientRect(); return { right:r.right, bottom:r.bottom, width:innerWidth, height:innerHeight }; })()`);
        assert.ok(settingsBounds.right <= settingsBounds.width + 1 && settingsBounds.bottom <= settingsBounds.height + 1, 'Settings fits at app zoom');
        await screenshot(`settings-appearance-${width}-${zoom}`);
        await key('Escape', 'Escape', 27);
        await until(() => evaluate(`document.querySelector('.settings-page') === null`));
        assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(more)})`), true);
        await click(more); await waitFor('.mode-more .popover-content');
        for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x: width / 2, y: 15, button: 'left', clickCount: 1 });
        assert.equal(await evaluate(`document.querySelector('.mode-more .popover-content') === null`), true);
        assert.equal(await evaluate(`Boolean(document.querySelector('.titlebar [aria-label^="Toggle"], .breadcrumb-repository'))`), false);
        for (const [toggle, left, right] of [[leftToggle, false, true], [rightToggle, false, false], [leftToggle, true, false], [rightToggle, true, true]]) {
          await click(toggle);
          await until(() => evaluate(`Boolean(document.querySelector('.sidebar')) === ${left} && Boolean(document.querySelector('.explorer-sidebar')) === ${right}`));
          const controls = await evaluate(`(() => {
            const toolbar = document.querySelector('.editor-toolbar').getBoundingClientRect();
            return [...document.querySelectorAll('.editor-toolbar-actions button')].map(button => {
              const r = button.getBoundingClientRect();
              return r.left >= toolbar.left && r.right <= toolbar.right && r.right <= innerWidth && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            });
          })()`);
          assert.deepEqual(controls, [true, true, true], 'Quick Open and both sidebar controls remain visible with either sidebar hidden');
          assert.equal(await evaluate(`document.querySelector('.conversation-tab-label > span:first-child').textContent`), 'repo');
          assert.equal(await evaluate(`document.querySelector('.conversation-tab-context').textContent`), 'Main·main');
          if (!left && !right) await screenshot(`focused-${width}-${zoom}`);
        }
        assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
      }
      await screenshot(`${name.toLowerCase()}-${width}-${zoom}`);
    }
  }
  await call('Page.reload'); await waitFor('.mode-switcher');
  assert.match(await evaluate(`getComputedStyle(document.querySelector('.mode-switcher button')).fontFamily`), /DM Sans/);
  await mode('Code');
  await click('.mode-more .popover-trigger'); await waitFor('.mode-menu-item');
  await click('.mode-menu-item'); await waitFor('.settings-page[open]');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[id^="aurora-"][role="switch"]')].map(input => input.checked)`), [true, false, false], 'aurora choices survive a renderer restart');
  await click('.settings-back');
  await checkDisconnect();
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ passed: true, modes: 2, taskCreates: rows.length - 2, comments: comments.length, hiddenNotesFallback: true }, null, 2));
  console.log(`Personal workspace acceptance passed: ${output}`);
} finally {
  socket?.close(); child?.kill(); for (const response of clients) response.end(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); workbench.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {}); await rm(vaultRoot, { recursive: true, force: true });
}
