/** Sidebar Orchestrator/Worker creation through the real workbench against a fake computer that keeps roles like the daemon. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RemoteWorkbench } from '../src/workbench.ts';
const { RoomRequestTimeoutError } = createRequire(import.meta.url)('@lucidity/shared/room-client');

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/sidebar-roles-check', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));

const repos = ['fixture/lucidity', 'fixture/notes'];
const now = new Date().toISOString();
const workers = [];
/** Role records keyed like the daemon: repo + worker, with Main under no worker. */
const roles = new Map(repos.map(repoId => [JSON.stringify([repoId, null]), { mode: 'orchestrator' }]));
const roleKey = (repoId, workerId) => JSON.stringify([repoId, workerId ?? null]);
const commands = [];
const turns = [];
let loseNextCreateReply = false;
/** Answers nothing and lands later, like a create-role still waiting for the repository lane. */
let delayNextCreate = false, delayedCreate;
/** Reports the new worktree as an Agent, like an older computer whose parent changed during creation. */
let releaseNextCreate = false;
let mainRevision = '0';
const titles = new Map();
const addWorker = (repoId, workerId, title) => {
  workers.push({ workerId, repoId, title, brief: '', workspaceId: workerId, conversationId: JSON.stringify(['code', repoId, workerId]),
    state: 'ready', branch: `lucidity/${workerId.slice(-4)}`, createdAt: now, updatedAt: now });
};
addWorker(repos[0], uuidv7(), 'Manual agent worktree');
roles.set(roleKey(repos[0], workers[0].workerId), { mode: 'direct' });

function list(repoId) {
  const shown = workers.filter(worker => !repoId || worker.repoId === repoId);
  const scopes = [...repos.filter(id => !repoId || id === repoId).map(id => ({ repoId: id })), ...shown.map(w => ({ repoId: w.repoId, workerId: w.workerId }))];
  return { workers: structuredClone(shown).map(worker => ({ ...worker, title: titles.get(worker.workerId) ?? worker.title })),
    openedCheckouts: repos, scope: { repoIds: repoId ? [repoId] : repos, revision: commands.length },
    orchestration: scopes.map(scope => {
      const role = roles.get(roleKey(scope.repoId, scope.workerId)) ?? { mode: 'direct' };
      return role.mode === 'worker' ? { ...scope, mode: 'worker', parentWorkerId: role.parentWorkerId } : { ...scope, mode: role.mode };
    }) };
}
function createRole(command) {
  const { repoId, workerId, orchestrationParent: parent } = command;
  const saved = roles.get(roleKey(repoId, workerId));
  const wanted = parent ? { mode: 'worker', parentWorkerId: parent.workerId } : { mode: 'orchestrator' };
  if (saved && JSON.stringify(saved) !== JSON.stringify(wanted)) throw Error('This worktree already has a different role. Refresh before trying again.');
  if (!saved && parent) {
    const lead = roles.get(roleKey(repoId, parent.workerId));
    const revision = parent.workerId ? '0' : mainRevision;
    if (lead?.mode !== 'orchestrator' || parent.revision !== revision || (parent.workerId && !workers.some(w => w.workerId === parent.workerId && w.repoId === repoId)))
      throw Error('That Orchestrator changed or is no longer available. Refresh before adding a Worker.');
  }
  roles.set(roleKey(repoId, workerId), wanted);
  if (!workers.some(worker => worker.workerId === workerId)) {
    const count = workers.filter(worker => worker.repoId === repoId).length + 1;
    addWorker(repoId, workerId, `Worktree ${count}`);
    if (!parent) titles.set(workerId, 'Orchestrator');
  }
}

const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Mac mini' },
    runtime: { protocol: 1, features: ['workspaces', 'worktree-roles'], permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
      providers: { claude: { installed: true, auth: 'ok' }, codex: { installed: true, auth: 'ok' } } } } },
  subscribe(listener) { connection.receive = listener; return () => {}; },
};
connection.client = { watchTurn() {}, unwatchTurn() {}, async request(request) {
  if (request.kind === 'repos') return { kind: 'repos', repos: repos.map(id => ({ id, branch: 'dev', allowInPlace: true })) };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
  if (request.kind === 'models') return { kind: 'models', provider: request.provider, models: [{ id: 'sonnet', label: 'Sonnet', efforts: ['high'], isDefault: true }] };
  if (request.kind === 'code') { turns.push(request); throw Error('No turn is expected in this fixture.'); }
  if (request.kind !== 'workspaces') throw Error(`Unexpected fixture request: ${request.kind}`);
  const command = request.command; commands.push(command);
  if (command.action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: mainRevision }, runs: [] } };
  if (command.action === 'model-settings') return { kind: 'workspaces', snapshot: { workers: [], modelPreferences: null } };
  if (command.action === 'overview') return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status: 'ready' } } };
  if (command.action === 'create-role') {
    if (delayNextCreate) { delayNextCreate = false; delayedCreate = command; throw new RoomRequestTimeoutError(request); }
    createRole(command);
    if (releaseNextCreate) { releaseNextCreate = false; roles.set(roleKey(command.repoId, command.workerId), { mode: 'direct' }); }
    if (loseNextCreateReply) { loseNextCreateReply = false; throw new RoomRequestTimeoutError(request); }
  }
  return { kind: 'workspaces', snapshot: list(command.repoId) };
} };

const clients = new Set();
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
}, undefined, { retryMs: 100 });
const bridge = `localStorage.setItem('desktop-onboarding:fixture', 'done'); const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };
if (!localStorage.getItem('workbench')) localStorage.setItem('workbench', JSON.stringify({ left: true, right: false }));`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n');
      clients.add(response); request.on('close', () => clients.delete(response)); return;
    }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      const result = method === 'listDevices' ? { devices: [], newDevices: [] }
        : method === 'connection' ? connection.view : await workbench.call(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result ?? null)); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url.split('?')[0]}`);
    if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid fixture path');
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(file)];
    response.setHeader('Content-Type', type ?? 'application/octet-stream');
    const data = await readFile(file);
    response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: String(error?.message ?? error) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const until = async (check, label = 'condition') => {
  for (let n = 0; n < 240; n++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 25)); }
  throw Error(`Fixture timed out waiting for ${label}`);
};
let child, socket;
try {
  workbench.reconcile();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } }, 'Chrome');
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map(); let next = 0;
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const settled = () => until(() => evaluate(`document.getAnimations().every(animation => animation.playState !== 'running')`), 'animations');
  const capture = async name => { await settled(); await writeFile(path.join(output, name), Buffer.from((await call('Page.captureScreenshot')).data, 'base64')); };
  const point = selector => evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2}; })()`);
  const hover = async selector => call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await point(selector) });
  const click = async selector => {
    await until(() => evaluate(`!document.querySelector(${JSON.stringify(selector)})?.disabled`), `${selector} enabled`);
    // Headless Chrome sometimes keeps a stale hover after the sidebar re-renders; move away and back until the action is reachable.
    const at = await until(async () => {
      const target = await point(selector);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target });
      await settled();
      const reachable = await evaluate(`document.elementFromPoint(${target.x}, ${target.y})?.closest(${JSON.stringify(selector)}) !== null`);
      return reachable && target;
    }, `${selector} under the pointer`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...at });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...at });
  };

  const button = label => `[aria-label=${JSON.stringify(label)}]`;
  const rows = () => evaluate(`[...document.querySelectorAll('.repository-group')].map(group => ({
    repo: group.querySelector('.repository-name').firstChild.textContent,
    rows: [...group.querySelectorAll('.workspace-motion:not(.workspace-exit)')].map(row => ({
      name: (row.querySelector('.worktree-descriptive-name') ?? row.querySelector('.workspace-select')).textContent, nested: row.classList.contains('workspace-delegated'),
      selected: row.querySelector('.workspace-select').getAttribute('aria-current') === 'page',
      label: row.querySelector('.workspace-select').getAttribute('aria-label'),
      actions: [...row.querySelectorAll('.sidebar-row-actions .icon-button')].map(button => button.getAttribute('aria-label')) })) }))`);
  const composerFocused = () => evaluate(`!!document.activeElement?.closest('.composer-editor')`);

  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  await call('Page.navigate', { url: origin });
  await until(() => evaluate(`document.querySelectorAll('.repository-group').length === 2`), 'repositories');
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(button('New Worker for Main'))})`), 'Main Orchestrator action');
  let sidebar = await rows();
  assert.deepEqual(sidebar[0].rows.map(row => row.name), ['Main', 'Manual agent worktree']);
  assert.ok(sidebar[0].rows[0].actions.includes('New Worker for Main'), 'an Orchestrator row offers a Worker');
  assert.ok(!sidebar[0].rows[1].actions.some(label => label.startsWith('New Worker')), 'an Agent row offers no Worker');
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(button('New Orchestrator in lucidity'))})`), true);

  await hover('.repository-group:first-of-type .repository-toggle');
  await capture('repository-row-actions.png');
  const before = commands.length;
  await click(button('New Orchestrator in lucidity'));
  await until(async () => (await rows())[0].rows.some(row => row.name === 'Orchestrator' && row.selected), 'new Orchestrator selected');
  await until(composerFocused, 'Orchestrator composer focus');
  const created = commands.slice(before).filter(command => command.action === 'create-role');
  assert.equal(created.length, 1);
  assert.equal(created[0].orchestrationMode, 'orchestrator');
  assert.equal(created[0].orchestrationParent, undefined);
  const lead = created[0].workerId;
  sidebar = await rows();
  const leadRow = sidebar[0].rows.find(row => row.name === 'Orchestrator');
  assert.equal(leadRow.nested, false, 'a new Orchestrator is standalone');
  assert.match(leadRow.label, /, Orchestrator$/);
  await until(() => evaluate(`document.querySelector('button.composer-orchestration-label')?.getAttribute('aria-label') === 'Agent mode: Orchestrator'`), 'Agent switch in composer');
  console.log('PASS: repository plus creates a standalone Orchestrator, selects it and focuses its composer with the Agent switch.');

  const leadSelect = `.workspace-row:has(${button('New Worker for Orchestrator')}) .workspace-select`;
  await hover(leadSelect);
  await capture('orchestrator-row-actions.png');
  await click(button('New Worker for Orchestrator'));
  await until(async () => (await rows())[0].rows.some(row => row.nested && row.selected), 'new Worker selected');
  await until(composerFocused, 'Worker composer focus');
  const worker = commands.filter(command => command.action === 'create-role').at(-1);
  assert.deepEqual(worker.orchestrationParent, { workerId: lead, revision: '0' });
  assert.equal(worker.orchestrationMode, undefined);
  sidebar = await rows();
  const leadIndex = sidebar[0].rows.findIndex(row => row.name === 'Orchestrator');
  assert.equal(sidebar[0].rows[leadIndex + 1].nested, true, 'the Worker sits directly under its Orchestrator');
  assert.match(sidebar[0].rows[leadIndex + 1].label, /Worker for Orchestrator/);
  assert.equal(await evaluate(`document.querySelector('button.composer-orchestration-label')?.getAttribute('aria-label')`), 'Worker actions');
  assert.equal(turns.length, 0, 'creation sent no message to an agent');
  await hover('.composer-editor');
  await capture('worker-nested.png');
  console.log('PASS: Orchestrator plus creates a Worker attached to that exact parent, nested and focused before any message.');

  connection.view.presence.daemonConnected = false; workbench.reconcile();
  connection.view.presence.daemonConnected = true; workbench.reconcile();
  await workbench.refresh();
  await call('Page.reload');
  await until(() => evaluate(`document.querySelectorAll('.workspace-delegated').length === 1`), 'nesting after reload');
  sidebar = await rows();
  assert.equal(sidebar[0].rows[sidebar[0].rows.findIndex(row => row.name === 'Orchestrator') + 1].nested, true);
  console.log('PASS: the role and nesting survive a reconnect and a renderer reload.');

  await click(button('New Worker for Main'));
  await until(async () => (await rows())[0].rows.filter(row => row.nested).length === 2, 'Main Worker');
  assert.deepEqual(commands.filter(command => command.action === 'create-role').at(-1).orchestrationParent, { revision: '0' });
  sidebar = await rows();
  assert.equal(sidebar[0].rows[1].nested, true, 'a Main Worker nests under Main');
  assert.equal(sidebar[1].rows.filter(row => row.nested).length, 0, 'the other repository is unaffected');

  const notesBefore = commands.length;
  await click(`.repository-group:nth-of-type(2) ${button('New Worker for Main')}`);
  await until(async () => (await rows())[1].rows.some(row => row.nested), 'notes Worker');
  const notesWorker = commands.slice(notesBefore).find(command => command.action === 'create-role');
  assert.equal(notesWorker.repoId, repos[1]);
  assert.deepEqual(notesWorker.orchestrationParent, { revision: '0' });
  console.log('PASS: Main Workers stay in their own repository.');

  const count = workers.length;
  loseNextCreateReply = true;
  await click(button('New Worker for Orchestrator'));
  await until(() => workers.length === count + 1 && !loseNextCreateReply, 'uncertain creation');
  await until(async () => (await rows())[0].rows.filter(row => row.nested && row.label.includes('Worker for Orchestrator')).length === 2, 'settled Worker');
  assert.equal(await evaluate(`!!document.querySelector('.error-toast')`), false, 'a lost reply that landed is not an error');
  assert.equal(workers.length, count + 1, 'an uncertain creation is confirmed once, not repeated');
  console.log('PASS: a lost reply is settled by listing, without a second Worktree.');

  const selectedBefore = workbench.snapshot.activeId;
  mainRevision = 'cleared';
  const refused = workers.length;
  await click(button('New Worker for Main'));
  await until(() => evaluate(`!!document.querySelector('.error-toast')`), 'changed parent error');
  assert.match(await evaluate(`document.querySelector('.error-toast').textContent`), /Orchestrator changed/);
  assert.equal(workers.length, refused, 'a changed parent creates nothing');
  assert.equal(workbench.snapshot.activeId, selectedBefore, 'a refused creation keeps the selection');
  await capture('changed-parent.png');
  console.log('PASS: a changed Orchestrator is refused with a clear message and no worktree.');

  const dismiss = () => evaluate(`document.querySelectorAll('[aria-label="Dismiss message"]').forEach(button => button.click())`);
  await dismiss();
  const released = workers.length, releasedFrom = workbench.snapshot.activeId;
  releaseNextCreate = true;
  await click(button('New Worker for Orchestrator'));
  await until(() => evaluate(`!!document.querySelector('.error-toast')`), 'unconfirmed role error');
  assert.match(await evaluate(`document.querySelector('.error-toast').textContent`), /did not confirm/);
  assert.equal(workers.length, released + 1);
  assert.equal(workbench.snapshot.activeId, releasedFrom, 'an unconfirmed role never takes the composer');
  console.log('PASS: a Worker the computer reports as an Agent is not selected.');

  await dismiss();
  const uncertain = workers.length, uncertainFrom = workbench.snapshot.activeId;
  delayNextCreate = true;
  await click(button('New Worker for Orchestrator'));
  await until(() => evaluate(`!!document.querySelector('.error-toast')`), 'uncertain creation error');
  assert.match(await evaluate(`document.querySelector('.error-toast').textContent`), /wasn’t created/);
  createRole(delayedCreate);
  await dismiss();
  await click(button('New Worker for Orchestrator'));
  await until(() => workbench.snapshot.activeId !== uncertainFrom, 'retried Worker selected');
  const attempts = commands.filter(command => command.action === 'create-role').slice(-2);
  assert.equal(attempts[1].workerId, attempts[0].workerId, 'a retry repeats the uncertain creation');
  assert.equal(workers.length, uncertain + 1, 'an uncertain creation that landed late is not duplicated');
  await until(() => evaluate(`!document.querySelector(${JSON.stringify(button('New Orchestrator in lucidity'))}).disabled`), 'creation finished');
  console.log('PASS: retrying an unconfirmed creation reuses its ID.');

  connection.view.presence.runtime.features = ['workspaces'];
  workbench.reconcile();
  await until(() => evaluate(`document.querySelector(${JSON.stringify(button('New Orchestrator in lucidity'))}).disabled`), 'old computer');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(button('New Worker for Main'))}).disabled`), true);
  assert.match(await evaluate(`document.querySelector(${JSON.stringify(button('New Worker for Main'))}).title`), /Update Lucidity/);
  console.log('PASS: an older computer disables both actions with an update hint.');

  connection.view.presence.runtime.features = ['workspaces', 'worktree-roles'];
  workbench.reconcile();
  await call('Emulation.setDeviceMetricsOverride', { width: 620, height: 650, deviceScaleFactor: 2, mobile: false });
  await evaluate(`document.body.style.zoom = 1.3`);
  await until(() => evaluate(`!document.querySelector(${JSON.stringify(button('New Worker for Main'))}).disabled`), 'actions back');
  await hover(leadSelect);
  assert.equal(await evaluate(`(() => { const list = document.querySelector('.workspace-list'); return list.scrollWidth <= list.clientWidth; })()`), true, 'the sidebar never overflows');
  await capture('orchestrator-row-actions-narrow.png');

  await evaluate(`document.body.style.zoom = 1`);
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await until(() => evaluate(`matchMedia('(hover: none)').matches`), 'touch layout');
  const plus = button('New Worker for Orchestrator');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(plus)})).display`), 'none', 'touch rows keep two persistent actions');
  const nestedBefore = (await rows())[0].rows.filter(row => row.nested).length;
  await evaluate(`document.querySelector(${JSON.stringify(button('More actions for Orchestrator'))}).click()`);
  await until(() => evaluate(`[...document.querySelectorAll('.worktree-context-menu [role="menuitem"]')].some(item => item.textContent === 'New Worker')`), 'New Worker menu item');
  await capture('orchestrator-menu-touch.png');
  // A late resize from the metrics change closes the menu, so reopen it until the item can be chosen.
  await until(() => evaluate(`(() => {
    const item = [...document.querySelectorAll('.worktree-context-menu [role="menuitem"]')].find(item => item.textContent === 'New Worker');
    if (item) { item.click(); return true; }
    document.querySelector(${JSON.stringify(button('More actions for Orchestrator'))}).click();
    return false;
  })()`), 'New Worker chosen');
  await until(async () => (await rows())[0].rows.filter(row => row.nested).length === nestedBefore + 1, 'menu Worker');
  assert.deepEqual(commands.filter(command => command.action === 'create-role').at(-1).orchestrationParent, { workerId: lead, revision: '0' });
  await call('Emulation.setTouchEmulationEnabled', { enabled: false });
  console.log('PASS: touch layouts reach New Worker from the More menu.');
  console.log(`Screenshots: ${output}`);
} finally {
  socket?.close();
  child?.kill();
  server.close();
  workbench.close?.();
}
