/** Exercise the built renderer with the real workbench and an isolated sidebar fixture. */
import assert from 'node:assert/strict';
import { checkExclusiveAccount } from './exclusive-account-check.mjs';
import { checkWorktreeActivity } from './worktree-activity-check.mjs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RemoteWorkbench } from '../src/workbench.ts';
import { createRequire } from 'node:module';
// Match the CommonJS loader used by the TypeScript workbench in this fixture.
const { RoomRequestTimeoutError } = createRequire(import.meta.url)('@lucidity/shared/room-client');

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/sidebar-check', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));
const clients = new Set();
let receive, finishArchive;
let rejectArchive = true;
let loseArchiveReply = false;
const commands = [];
const modelRequests = [];
const savedModels = new Map();
let overviewUpdating = true;
let activityRecovery;
let failActivityRead = false;
let pauseAdmission = false;
let finishActivityRetry;
let holdActivityRead = false, finishHeldActivityRead;
let finishNameRefresh;
let rejectNameRefresh = false;
let interceptedDrag;
let handoffState;
let holdWorkspaceList;
let providerAccounts;
let orchestration;
let orchestrationRows = [];
let finishOrchestration;
const orchestrationRequests = [];
const createdRoles = new Map();
function delayWorkspaceList() {
  let release;
  holdWorkspaceList = new Promise(resolve => { release = resolve; });
  return () => { holdWorkspaceList = undefined; release(); };
}
const source = { version: 1, conversationId: 'fixture-main', messageId: 'fixture-message', kind: 'prompt', revision: 'a'.repeat(64) };
const overview = { title: 'Improve the sidebar', summary: 'You refined worktree labels and archive feedback. You are now improving the Activity panel so a compact overview leaves more room for the conversation timeline and its recent topics.', sourceVersion: 1, updatedAt: new Date().toISOString(),
  topics: [{ id: 'labels', title: 'Worktree labels', summary: 'Keep descriptive names stable.', decisions: ['Keep the label on hover.', 'Add a rename control.'], sources: [source], decisionSources: [[source], [source]],
    decisionCompletionSources: [[], [{ ...source, kind: 'reply', messageId: 'completion' }]] }] };
const workers = [{ workerId: '01900000-0000-7000-8000-000000000001', repoId: 'fixture/lucidity',
  title: 'Sidebar navigation and archive controls', brief: '', workspaceId: 'fixture-worker',
  conversationId: 'worker:fixture', state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }];
const longRepoName = 'iocl-hydraulic-model';
const repos = ['fixture/lucidity', `fixture/${longRepoName}`];
let avatarUnavailable = false;
const avatarRequests = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Mac mini' } } },
  subscribe(listener) { receive = listener; return () => {}; },
};
connection.client = { watchTurn() {}, unwatchTurn() {}, async request(request) {
  if (pauseAdmission && request.kind === 'repos') throw Object.assign(new Error('Computer update in progress; new work is paused'), { code: 'daemon_updating' });
  if (request.kind === 'repos') return { kind: 'repos', repos: repos.map((id, index) => ({id, branch: index === 0 ? 'dev' : 'feature/a-long-working-branch-name', allowInPlace: true,
    htmlUrl: id === repos[0] ? 'https://github.com/example-owner/lucidity' : undefined })) };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
  if (request.kind === 'models') {
    modelRequests.push(request);
    return { kind: 'models', provider: request.provider, models: [{ id: 'sonnet', label: 'Sonnet', efforts: ['high'], isDefault: true }] };
  }
  if (request.kind === 'workspaces') {
    const command = request.command; commands.push(command);
    if (command.action === 'list' && holdWorkspaceList) await holdWorkspaceList;
    if (command.action === 'save-model-settings') savedModels.set(command.workerId ?? command.repoId, command.modelPreferences);
    if (command.action === 'model-settings') return { kind: 'workspaces', snapshot: { workers: [], modelPreferences: savedModels.get(command.workerId ?? command.repoId) ?? null } };
    if (command.action === 'overview') {
      if (holdActivityRead) await new Promise(resolve => { finishHeldActivityRead = resolve; });
      if (failActivityRead) throw new Error('SECRET provider raw output');
      if (command.retry) await new Promise(resolve => { finishActivityRetry = resolve; });
      if (activityRecovery) return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status: 'error', overview, recovery: activityRecovery } } };
      const status = overviewUpdating ? 'updating' : 'ready'; overviewUpdating = false;
      return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status, ...(status === 'ready' ? { overview } : {}) } } };
    }
    if (command.action === 'overview-source') return { kind: 'workspaces', snapshot: { workers: [], sourceResult: { status: 'available', source, role: 'user', text: 'Keep the label on hover.' } } };
    if (command.action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
      ...(!command.workerId || command.workerId === workers[0].workerId
        ? [{ requestId: '01900000-0000-7000-8000-000000000005', prompt: 'Keep the sidebar tidy.', terminated: true,
          frames: [{seq: 1, type: 'done', text: 'Your saved conversation stays available when you close and reopen the repository.'}] }] : []),
      ...(handoffState && !command.workerId ? [{
        requestId: '01900000-0000-7000-8000-000000000007', prompt: '', terminated: true,
        linkedCompletion: { handoffId: '01900000-0000-7000-8000-000000000006' },
        frames: [{ seq: 1, type: 'done', text: 'Worker · Reply received\n\n**Checked** the change.' }],
      }, { requestId: '01900000-0000-7000-8000-000000000006', prompt: 'Canonical handoff', terminated: false,
        agentHandoff: { sender: 'Seamless device switching', message: 'Alice asked me to keep working with Main.',
          owner: { id: '01900000-0000-7000-8000-000000000010', name: 'Alice Morgan', handle: 'alice', avatarUrl: null },
          sourceConversationId: JSON.stringify(['code', workers[0].repoId, workers[0].workerId]) },
        frames: [{seq: 1, type: 'queue_state', state: handoffState}] }] : []),
    ] } };
    if (command.action === 'archive') {
      await new Promise(resolve => { finishArchive = resolve; });
      if (rejectArchive) throw Error('Exit this worktree’s terminal before archiving.');
      if (loseArchiveReply) throw new RoomRequestTimeoutError(request);
      workers.find(worker => worker.workerId === command.workerId).state = 'archived';
    }
    if (command.action === 'create-role') {
      workers.push({ ...workers[0], workerId: command.workerId, repoId: command.repoId, title: 'Worktree 2', state: 'ready' });
      createdRoles.set(command.workerId, { repoId: command.repoId, workerId: command.workerId, mode: 'orchestrator' });
    }
    if (command.action === 'create') workers.push({ ...workers[0], workerId: command.workerId, repoId: command.repoId, title: 'Worktree 2', state: 'ready' });
    if (command.action === 'rename') workers.find(worker => worker.workerId === command.workerId).title = command.title;
    if (command.action === 'refresh-title') {
      await new Promise(resolve => { finishNameRefresh = resolve; });
      if (rejectNameRefresh) throw Error('Name provider unavailable.');
      workers.find(worker => worker.workerId === command.workerId).title = 'Refine Activity';
    }
    return { kind: 'workspaces', snapshot: { workers: structuredClone(workers), openedCheckouts: repos,
      ...(createdRoles.size ? { orchestration: structuredClone([...createdRoles.values()]) } : {}) } };
  }
  throw Error(`Unexpected fixture request: ${request.kind}`);
} };
function withOrchestration(snapshot) {
  if (!orchestration) return snapshot;
  return { ...snapshot, workspaces: [...snapshot.workspaces, ...orchestrationRows].map(workspace => ({
    ...workspace, ...orchestration[workspace.id],
  })) };
}
const workbench = new RemoteWorkbench(connection, event => {
  if (event.type === 'snapshot') event = { ...event, snapshot: withOrchestration(event.snapshot) };
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});
// These fixtures exercise an existing account; onboarding has its own acceptance check.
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
      if (method === 'renameDevice') connection.view.device.name = input.name.trim();
      if (method === 'takeControl') { connection.view.presence.readOnly = false; connection.view.presence.controllerId = connection.view.device.id; }
      if (method === 'setOrchestrationMode') {
        orchestrationRequests.push(input);
        await new Promise(resolve => { finishOrchestration = resolve; });
        orchestration[input.workspaceId].orchestrationMode = input.mode;
      }
      const result = method === 'listDevices' ? { devices: [], newDevices: [] }
        : ['connection', 'renameDevice', 'takeControl'].includes(method) ? connection.view
        : method === 'providerAccounts' && providerAccounts ? await providerAccounts(input)
        : method === 'setOrchestrationMode' ? workbench.snapshot
        : await workbench.call(method, input);
      // Activation can finish after the snapshot event. Both paths must carry the same roles.
      const answer = Array.isArray(result?.workspaces) ? withOrchestration(result) : result;
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(answer)); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url}`);
    if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid fixture path');
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(file)];
    response.setHeader('Content-Type', type ?? 'application/octet-stream');
    const data = await readFile(file);
    response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: String(error) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let child, socket;
const pending = new Map(); let next = 0;
const until = async (check) => { for (let n = 0; n < 200; n++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 25)); } throw Error('Fixture timed out'); };
try {
  fixture: {
  const finishInitialList = delayWorkspaceList();
  workbench.reconcile();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => { console.error(error); });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); }
    if (result.method === 'Input.dragIntercepted') interceptedDrag = result.params.data;
    if (result.method === 'Fetch.requestPaused') {
      const { requestId, request: image } = result.params;
      avatarRequests.push(image);
      const response = avatarUnavailable
        ? call('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' })
        : image.url.startsWith('https://github.com/')
          ? call('Fetch.fulfillRequest', { requestId, responseCode: 302, responseHeaders: [{name: 'Location', value: 'https://avatars.githubusercontent.com/u/123?s=40'}] })
          : call('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{name: 'Content-Type', value: 'image/png'}],
            body: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' });
      response.catch(error => console.error(error));
    }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  await call('Fetch.enable', {patterns: [{urlPattern: 'https://github.com/*', resourceType: 'Image'}, {urlPattern: 'https://avatars.githubusercontent.com/*', resourceType: 'Image'}]});
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin });
  const restoring = `!!document.querySelector('.repository-restoring-spinner')`;
  const captureRestore = async name => writeFile(path.join(output, name), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await until(() => evaluate(restoring));
  assert.equal(await evaluate(`document.querySelector('.repository-heading [role="status"]').textContent`), 'Restoring repositories and worktrees');
  assert.equal(await evaluate(`!!document.querySelector('.sidebar-empty')`), false);
  assert.equal(await evaluate(`document.querySelector('.repository-heading [aria-label="Open repository"]').disabled`), false);
  await captureRestore('repository-restore-initial.png');
  finishInitialList();
  await until(() => evaluate(`Boolean(document.querySelector('.composer-editor'))`));
  await until(() => evaluate(`!(${restoring})`));
  await workbench.refresh();
  const initialSelection = workbench.snapshot.activeId;
  const finishRefreshList = delayWorkspaceList();
  const refreshing = workbench.refresh();
  await new Promise(resolve => setTimeout(resolve, 260));
  assert.equal(await evaluate(restoring), false, 'routine refresh does not make the sidebar show a spinner');
  finishRefreshList();
  await refreshing;
  const finishReconnectList = delayWorkspaceList();
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  connection.view.presence.daemonConnected = true; workbench.reconcile();
  await until(() => evaluate(restoring));
  assert.equal(workbench.snapshot.activeId, initialSelection);
  assert.equal(await evaluate(`document.querySelectorAll('.repository-group').length`), 2, 'cached repositories remain visible during restoration');
  await captureRestore('repository-restore-reconnect.png');
  finishReconnectList();
  await until(() => evaluate(`!(${restoring})`));
  await captureRestore('repository-restore-settled.png');
  console.log('PASS: delayed repository restoration is announced at startup and reconnect, keeps cached rows and controls, and stops when the listing settles.');
  const click = async (selector, button = 'left') => {
    const point = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:rect.x + rect.width / 2, y:rect.y + rect.height / 2}; })()`);
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
    await call('Input.dispatchMouseEvent', {type:'mousePressed', button, clickCount:1, ...point});
    await call('Input.dispatchMouseEvent', {type:'mouseReleased', button, clickCount:1, ...point});
  };
  const hover = async selector => {
    const point = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:rect.x + rect.width / 2, y:rect.y + rect.height / 2}; })()`);
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
  };
  const originalWorkspace = workbench.snapshot.activeId;
  const sourceWorkspace = workbench.snapshot.workspaces.find(workspace => workspace.workerId === workers[0].workerId);
  const agentMode = 'button.composer-orchestration-label';
  const draft = 'Keep this draft when the mode changes.';
  const key = async (key, code, vk) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };
  assert.equal(await evaluate(`!!document.querySelector('.composer-orchestration-label')`), false, 'missing mode stays hidden');
  orchestration = {
    [originalWorkspace]: { orchestrationMode: 'orchestrator', canChangeOrchestration: true },
    [sourceWorkspace.id]: { orchestrationMode: 'worker', orchestratorWorkspaceId: originalWorkspace },
  };
  const checkAlignment = async name => {
    for (const [width, height, touch, scale] of [[1280, 800, false, 1], [800, 700, false, 1], [800, 700, true, 1], [620, 650, false, 1.3]]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      await call('Emulation.setTouchEmulationEnabled', { enabled: touch });
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 450, y: 350 });
      await until(() => evaluate(`matchMedia('(hover: none)').matches === ${touch} && !document.querySelector('.workspace-enter,.workspace-exit')`));
      const rows = await evaluate(`[...document.querySelectorAll('.repository-group')].flatMap(group => {
        const center = el => { const rect = el.getBoundingClientRect(); return rect.x + rect.width / 2; };
        const avatar = center(group.querySelector('.repository-avatar'));
        return [...group.querySelectorAll('.workspace-select')].map((button, index, buttons) => ({
          name: button.getAttribute('aria-label'), delegated: !!button.closest('.workspace-delegated'),
          offset: center(button.querySelector('.workspace-icon')) - avatar, height: button.getBoundingClientRect().height,
          gap: index ? button.closest('.workspace-row').getBoundingClientRect().top
            - buttons[index - 1].closest('.workspace-row').getBoundingClientRect().bottom : null,
        }));
      })`);
      assert.ok(rows.some(row => row.delegated) && rows.some(row => !row.delegated));
      for (const row of rows) {
        assert.equal(row.offset, row.delegated ? 12 : 0, row.name);
        assert.ok(row.height >= 36, row.name);
        if (row.gap !== null) assert.equal(row.gap, 0, `${row.name} abuts the previous worktree row`);
      }
      assert.ok(await evaluate(`[...document.querySelectorAll('.main-worktree-label')].every(label =>
        label.clientWidth >= label.querySelector('.worktree-descriptive-name').offsetWidth)`), 'Main remains readable');
      if (width === 800) await captureRestore(`${name}-${touch ? 'touch' : 'narrow'}.png`);
    }
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  };
  await checkExclusiveAccount({ workbench, connection, call, evaluate, until, captureRestore, click, hover, key, checkAlignment,
    bridge: handler => { providerAccounts = handler; } });
  orchestration = undefined;
  await workbench.refresh();
  await until(() => evaluate("!document.querySelector('.composer-orchestration-label')"));
  orchestration = {
    [originalWorkspace]: { orchestrationMode: 'orchestrator', orchestrationPending: true, canChangeOrchestration: true },
    [sourceWorkspace.id]: { orchestrationMode: 'worker', orchestratorWorkspaceId: originalWorkspace, canChangeOrchestration: true },
  };
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${agentMode}')?.textContent === 'Orchestrator'`));
  assert.equal(await evaluate(`!!document.querySelector('.workspace-orchestrator-icon')`), false, 'predicted mode has no sidebar icon');
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.insertText', { text: draft });
  await until(() => evaluate(`document.querySelector('.composer-editor')?.textContent === ${JSON.stringify(draft)}`));
  await captureRestore('orchestration-wide.png');
  await evaluate(`document.querySelector('${agentMode}').focus()`);
  await key('ArrowDown', 'ArrowDown', 40);
  const menu = '.composer-orchestration-menu';
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${menu} button')].map(button => [button.textContent, button.getAttribute('aria-checked')])`), [['Orchestrator', 'true'], ['Agent', 'false']]);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Orchestrator');
  await key('ArrowDown', 'ArrowDown', 40);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Agent');
  await captureRestore('orchestration-menu.png');
  await key('Escape', 'Escape', 27);
  assert.equal(await evaluate(`document.activeElement.matches('${agentMode}') && !document.querySelector('${menu}')`), true);
  await key('ArrowUp', 'ArrowUp', 38);
  await key('Enter', 'Enter', 13);
  await until(() => orchestrationRequests.length === 1);
  assert.deepEqual(orchestrationRequests[0], { workspaceId: originalWorkspace, mode: 'direct' });
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true, 'send waits for confirmation');
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await key('Enter', 'Enter', 13);
  assert.equal(await evaluate(`document.querySelector('.composer-editor').textContent`), draft);
  finishOrchestration();
  await until(() => evaluate(`document.querySelector('${agentMode}')?.textContent === 'Agent'`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor').textContent`), draft);
  await call('Emulation.setDeviceMetricsOverride', { width: 620, height: 650, deviceScaleFactor: 1, mobile: false });
  await click(agentMode);
  assert.ok(await evaluate(`(() => {
    const actions = document.querySelector('.composer-actions').getBoundingClientRect();
    const send = document.querySelector('.send-button').getBoundingClientRect();
    const mode = document.querySelector('${agentMode}').getBoundingClientRect();
    const panel = document.querySelector('${menu}').getBoundingClientRect();
    return mode.right <= send.left && send.right < actions.right && panel.x >= 0 && panel.right <= window.innerWidth;
  })()`), 'narrow composer and menu stay within the viewport');
  await captureRestore('orchestration-narrow.png');
  await key('Escape', 'Escape', 27);
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', commands: ['selectAll'] });
  await key('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('.composer-editor').textContent`));
  await click('.repository-group:first-child .workspace-motion:nth-child(2) .workspace-select');
  await until(() => evaluate(`document.querySelector('${agentMode}')?.textContent === 'Worker'`));
  await click(agentMode);
  assert.equal(await evaluate(`document.querySelector('${agentMode}').getAttribute('aria-label')`), 'Worker actions');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${menu} button')].map(b => [b.textContent, b.getAttribute('role')])`), [['Take over as Orchestrator', 'menuitem']]);
  await key('End', 'End', 35);
  await key('Enter', 'Enter', 13);
  await until(() => orchestrationRequests.length === 2);
  assert.deepEqual(orchestrationRequests[1], { workspaceId: sourceWorkspace.id, mode: 'orchestrator' });
  finishOrchestration();
  await until(() => evaluate(`document.querySelector('${agentMode}')?.textContent === 'Orchestrator' && !document.querySelector('.workspace-delegated .selected')`));
  await click(agentMode);
  await key('End', 'End', 35);
  assert.equal(await evaluate('document.activeElement.textContent'), 'New Orchestrator');
  await key('Escape', 'Escape', 27);
  orchestration[sourceWorkspace.id].orchestrationMode = 'worker';
  const fixtureRow = (name, fields = {}) => {
    const payload = JSON.parse(Buffer.from(sourceWorkspace.id.slice('remote:'.length), 'base64url').toString());
    const id = 'remote:' + Buffer.from(JSON.stringify([...payload, name])).toString('base64url');
    return { ...sourceWorkspace, id, name, ...fields };
  };
  const manual = fixtureRow('Manual worktree', { orchestrationMode: 'direct' });
  const coordinator = fixtureRow('Orchestrator', { orchestrationMode: 'orchestrator' });
  const longCoordinator = fixtureRow('Review the compiler and build system across every supported platform', {
    repoId: repos[1], orchestrationMode: 'orchestrator',
  });
  const delegated = fixtureRow('iPhone preference check', { orchestrationMode: 'worker', orchestratorWorkspaceId: coordinator.id });
  const orphan = fixtureRow('Previous worker', { orchestrationMode: 'worker', orchestratorWorkspaceId: 'missing' });
  const other = fixtureRow('Other repository worker', { repoId: repos[1], orchestrationMode: 'worker', orchestratorWorkspaceId: coordinator.id });
  orchestrationRows = [manual, delegated, orphan, coordinator, other, longCoordinator];
  orchestration[originalWorkspace] = { orchestrationMode: 'orchestrator', canChangeOrchestration: false };
  await workbench.refresh();
  const rows = `[...document.querySelectorAll('.repository-group:first-child .workspace-motion')]`;
  await until(() => evaluate(`${rows}.length === 6`));
  assert.deepEqual(await evaluate(`${rows}.slice(2).map(row => [row.querySelector('.worktree-title').textContent, row.classList.contains('workspace-delegated')])`),
    [['Manual worktree', false], ['Previous worker', false], ['Orchestrator', false], ['iPhone preference check', true]]);
  assert.equal(await evaluate(`document.querySelector('.repository-group:last-child .workspace-delegated') === null`), true, 'a parent in another repository cannot group a worker');
  assert.equal(await evaluate(`document.querySelectorAll('.workspace-orchestrator-icon').length`), 3, 'assigned Main and both worktrees have the icon');
  assert.match(await evaluate(`document.querySelector('.workspace-row.selected .workspace-select').getAttribute('aria-label')`), /Worker for Main/);
  await until(() => evaluate(`!document.querySelector('.workspace-enter')`));
  await captureRestore('orchestration-sidebar.png');
  await checkAlignment('orchestration-sidebar');
  const reused = fixtureRow('Account checks for delegated work', { orchestrationMode: 'direct' });
  orchestrationRows.unshift(reused);
  await workbench.refresh();
  await until(() => evaluate(`${rows}.length === 7 && !document.querySelector('.workspace-enter')`));
  const reusedRow = `document.querySelector('.workspace-select[aria-label^="${reused.name},"]').closest('.workspace-motion')`;
  const originalIndex = await evaluate(`${rows}.indexOf(${reusedRow})`);
  Object.assign(reused, { assignedByWorkspaceId: coordinator.id, status: 'running', hasActiveTurn: true });
  await workbench.refresh();
  const assignmentRow = `.workspace-select[aria-label^="${reused.name},"][aria-label*="Worker for Orchestrator"]`;
  await until(() => evaluate(`!!document.querySelector('${assignmentRow}') && !document.querySelector('.workspace-enter')`));
  assert.deepEqual(await evaluate(`${rows}.map(row => row.querySelector('.worktree-title').textContent).slice(-3)`),
    ['Orchestrator', delegated.name, reused.name], 'temporary and permanent workers follow the same parent');
  await checkAlignment('orchestration-reused');
  await captureRestore('orchestration-reused.png');
  reused.hasActiveTurn = false;
  reused.status = 'idle';
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('${assignmentRow}')`));
  assert.equal(await evaluate(`${rows}.indexOf(${reusedRow})`), originalIndex);
  assert.equal(await evaluate(`${reusedRow}.classList.contains('workspace-delegated')`), false);
  await captureRestore('orchestration-reused-done.png');
  orchestrationRows.shift();
  await workbench.refresh();
  await until(() => evaluate(`${rows}.length === 6`));
  const orchestrationViewports = [[1280, 800, 1], [620, 650, 1.3]];
  for (const [width, height, scale] of orchestrationViewports) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    for (const [title, long] of [['Main', false], [coordinator.name, false], [longCoordinator.name, true]]) {
      const selector = `.workspace-select[aria-label^="${title},"]`;
      const controls = `${selector} + .sidebar-row-actions`;
      const layout = () => evaluate(`(() => {
        const button = document.querySelector(${JSON.stringify(selector)});
        const label = button.querySelector(${JSON.stringify(title === 'Main' ? '.worktree-descriptive-name' : '.worktree-title')});
        const icon = button.querySelector('.workspace-orchestrator-icon');
        const actions = button.nextElementSibling;
        const bounds = icon.getBoundingClientRect();
        const text = label.getBoundingClientRect();
        return { gap: bounds.left - text.right, iconX: bounds.left, iconWidth: bounds.width,
          labelX: text.left, rowHeight: button.getBoundingClientRect().height,
          truncated: label.scrollWidth > label.clientWidth, clearance: actions.getBoundingClientRect().left - bounds.right,
          opacity: getComputedStyle(actions).opacity, mask: getComputedStyle(button.querySelector('.worktree-title')).maskImage };
      })()`);
      const assertInlineGlyph = placement => {
        assert.ok(placement.gap > 0 && placement.gap <= 7, `${title} glyph sits beside the visible text`);
        assert.equal(placement.iconWidth, 13);
        assert.equal(placement.mask, 'none');
      };
      await hover('.composer-editor');
      const rest = await layout();
      assert.equal(rest.opacity, '0');
      assert.equal(rest.truncated, long, `${title} uses the full row while actions are hidden`);
      assertInlineGlyph(rest);
      if (title === coordinator.name) {
        await until(() => evaluate(`[...document.querySelectorAll('.workspace-row > .sidebar-row-actions')]
          .every(actions => getComputedStyle(actions).opacity === '0')`));
        await captureRestore(`orchestration-short-idle-${width}.png`);
      }
      const action = `${controls} button:last-child`;
      await hover(action);
      await until(() => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(controls)})).opacity === '1'`));
      const hovered = await layout();
      assertInlineGlyph(hovered);
      assert.ok(hovered.clearance >= 0, `${title} glyph is clear of visible actions`);
      assert.equal(hovered.labelX, rest.labelX);
      assert.equal(hovered.rowHeight, rest.rowHeight);
      if (!hovered.truncated) assert.equal(hovered.iconX, rest.iconX, 'hover keeps a fitting title and glyph in place');
      // New Worker joins More and Archive on Orchestrator worktree rows, so a short title shortens while they show.
      if (width === 1280 || title === 'Main') assert.equal(hovered.truncated, long || title === coordinator.name, title);
      assert.equal(await evaluate(`(() => {
        const button = document.querySelector(${JSON.stringify(action)});
        const {x, y, width, height} = button.getBoundingClientRect();
        return !button.disabled && document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button') === button;
      })()`), true, `${title} row action is independently clickable`);
      if (title !== 'Main') await captureRestore(`orchestration-${long ? 'long' : 'short'}-hover-${width}.png`);
      await hover('.composer-editor');
      assert.deepEqual(await layout(), rest, 'leaving the row restores its idle title width');
      await key('Tab', 'Tab', 9);
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      assert.deepEqual(await layout(), hovered, 'keyboard focus reserves the same space as hover');
      await click('.composer-editor');
      if (title === coordinator.name) {
        const row = `document.querySelector(${JSON.stringify(selector)}).closest('.workspace-row')`;
        await evaluate(`${row}.classList.add('is-archiving')`);
        assert.deepEqual(await layout(), hovered, 'pending archive keeps the actions clear of the title after the pointer leaves');
        await evaluate(`${row}.classList.remove('is-archiving')`);
      }
      await call('Emulation.setTouchEmulationEnabled', { enabled: true });
      await until(() => evaluate(`matchMedia('(hover: none)').matches &&
        getComputedStyle(document.querySelector(${JSON.stringify(controls)})).opacity === '1'`));
      const touch = await layout();
      assertInlineGlyph(touch);
      assert.ok(touch.clearance >= 0, `${title} glyph is clear of persistent touch actions`);
      await call('Emulation.setTouchEmulationEnabled', { enabled: false });
      await until(() => evaluate(`matchMedia('(hover: hover)').matches`));
    }
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('[aria-label^="Orchestrator,"]').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  await until(() => evaluate(`${rows}.at(-1).querySelector('.worktree-title').textContent === 'Previous worker'`));
  assert.deepEqual(await evaluate(`${rows}.slice(3, 5).map(row => row.querySelector('.worktree-title').textContent)`),
    ['Orchestrator', 'iPhone preference check'], 'moving the parent keeps the worker beneath it');
  const otherMainWorkspace = workbench.snapshot.workspaces.find(workspace => workspace.repoId === repos[1] && !workspace.isolated);
  orchestration[otherMainWorkspace.id] = { orchestrationMode: 'orchestrator' };
  orchestrationRows = orchestrationRows.filter(workspace => workspace.repoId !== repos[1]);
  await workbench.refresh();
  const closeMain = `[aria-label="Close Main in ${longRepoName}"]`;
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(closeMain)}) && !document.querySelector('.workspace-exit')`));
  for (const [width, height, scale] of orchestrationViewports) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await hover(closeMain);
    assert.equal(await evaluate(`(() => {
      const close = document.querySelector(${JSON.stringify(closeMain)});
      const icon = close.closest('.workspace-row').querySelector('.workspace-orchestrator-icon');
      const {x, y, width, height} = close.getBoundingClientRect();
      return icon.getBoundingClientRect().right < x && document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button') === close;
    })()`), true, 'Main can show its role and an independently clickable Close');
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await click('.repository-group:first-child .workspace-select');
  await until(() => workbench.snapshot.activeId === originalWorkspace);
  await until(() => evaluate(`document.querySelector('span.composer-orchestration-label')?.textContent === 'Orchestrator'`));
  orchestration = undefined;
  orchestrationRows = [];
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('.composer-orchestration-label')`));
  console.log('PASS: orchestration options, keyboard focus, pending send guard, retained draft, and owner promotion of an idle worker.');
  console.log('PASS: short and truncated titles and Main keep the role glyph beside the label, Archive and Close remain reachable, and worker indent stays 12px.');
  if (process.argv.includes('--orchestration-only')) break fixture;
  for (const state of ['running', 'queued']) {
    handoffState = state;
    await workbench.refresh();
    const selector = `${state === 'queued' ? '.queue-message' : '.message'}.agent-handoff .agent-worktree-link`;
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`));
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`), 'Seamless device switching');
    await until(() => evaluate(`!!document.querySelector('.message.assistant.agent-handoff')`));
    assert.deepEqual(await evaluate(`(() => {
      const report = document.querySelector('.message.assistant.agent-handoff');
      return [getComputedStyle(report).borderTop, report.querySelector('strong')?.textContent,
        !!report.querySelector('.agent-handoff-origin time'), report.textContent.split('Reply received').length - 1,
        document.querySelectorAll('.message.assistant.agent-handoff').length];
    })()`), ['1px solid rgb(199, 163, 62)', 'Checked', true, 1, 1]);
    if (state === 'running') {
      await writeFile(path.join(output, 'handoff-worktree-link.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
      await click(selector);
    } else {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }
    await until(() => workbench.snapshot.activeId === sourceWorkspace.id).catch(async error => {
      console.error('Handoff navigation', { state, expected: sourceWorkspace.id, actual: workbench.snapshot.activeId,
        notice: await evaluate(`document.querySelector('.notice-stack')?.textContent`),
        link: await evaluate(`document.querySelector(${JSON.stringify(selector)})?.outerHTML`), commands: commands.slice(-5) });
      throw error;
    });
    await until(() => evaluate(`document.querySelector('.workspace-row.selected .worktree-title')?.textContent === ${JSON.stringify(sourceWorkspace.name)}`));
    assert.equal(await evaluate(`!!document.querySelector('.messages')`), true, 'source opens its conversation');
    await click('.repository-group:first-child .workspace-row:first-child .workspace-select');
    await until(() => workbench.snapshot.activeId === originalWorkspace);
  }
  handoffState = undefined;
  receive({ type: 'frame', frame: { requestId: '01900000-0000-7000-8000-000000000006', seq: 2, type: 'cancelled', queueAction: 'cancel' } });
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('.agent-worktree-link')`));
  console.log('PASS: handoff titles open the recorded source worktree by mouse and keyboard from history and queue, despite different current names.');
  // A device roster is metadata, never a request to transfer control to a remote device.
  connection.view.device = { id: 'desktop', name: 'Mac mini', kind: 'desktop' };
  Object.assign(connection.view.presence, { deviceId: 'desktop', controllerId: 'ipad', readOnly: true,
    devices: [ { ...connection.view.device, connected: true }, { id: 'ipad', name: 'iPad', kind: 'tablet', connected: true }, { id: 'iphone', name: 'iPhone', kind: 'phone', connected: false } ] });
  const publishConnection = () => { for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'connection', connection: connection.view })}\n\n`); };
  publishConnection();
  await until(() => evaluate(`document.querySelector('.computer-badge-name')?.textContent === 'iPad'`));
  assert.equal(await evaluate(`document.querySelectorAll('.computer-badge .popover-trigger svg').length`), 1, 'only the active device icon appears');
  assert.equal(await evaluate(`!!document.querySelector('.computer-badge-icon .lucide-tablet')`), true);
  connection.view.presence.controllerId = 'iphone'; publishConnection();
  await until(() => evaluate(`document.querySelector('.computer-badge-name')?.textContent === 'iPhone'`));
  assert.equal(await evaluate(`!!document.querySelector('.computer-badge-icon .lucide-smartphone')`), true);
  connection.view.presence.controllerId = 'ipad'; publishConnection();
  await click('.computer-badge .popover-trigger');
  assert.equal(await evaluate(`Boolean(document.querySelector('.computer-explanation'))`), false);
  assert.equal(await evaluate(`document.querySelectorAll('.control-devices li').length`), 3);
  assert.equal(await evaluate(`document.querySelector('.control-devices li:last-child span').textContent`), 'Off relay');
  const computerReachability = `[...document.querySelectorAll('.code-connection-details dt')]
    .find(label => label.textContent === 'Computer')?.nextElementSibling?.textContent`;
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.device-edit')).opacity`), '0');
  assert.equal(await evaluate(`document.querySelector('.device-menu-heading span').textContent`), 'Devices');
  await click('[aria-label="Device settings"]');
  await until(() => evaluate(`Boolean(document.querySelector('.settings-page[open] .devices-settings'))`));
  assert.equal(await evaluate(`Boolean(document.querySelector('.computer-devices'))`), false, 'device settings closes the popover');
  await click('.settings-back');
  await click('.computer-badge .popover-trigger');
  const originalDevice = connection.view.device;
  const originalRoster = connection.view.presence.devices;
  connection.view.device = { id: 'windows', name: 'Windows PC 2', kind: 'desktop' };
  connection.view.localComputerId = 'windows-computer';
  Object.assign(connection.view.presence, { deviceId: 'windows', controllerId: 'windows', readOnly: false, automaticControl: 1,
    devices: [{ ...originalDevice, connected: true, localComputerId: 'fixture-computer' },
      { id: 'mac-beta', name: 'Mac beta', kind: 'desktop', connected: false, localComputerId: 'fixture-computer' },
      { ...connection.view.device, connected: true }, ...originalRoster.slice(1)] });
  publishConnection();
  await until(() => evaluate(`document.querySelector('.computer-badge-name')?.textContent === 'Windows PC 2'`));
  assert.equal(await evaluate(`document.querySelectorAll('.control-devices li').length`), 3, 'remote host and all its linked app profiles share one row');
  assert.doesNotMatch(await evaluate(`document.querySelector('.control-devices').textContent`), /Mac/);
  assert.doesNotMatch(await evaluate(`document.querySelector('.coding-computer-card').textContent`), /This device/);
  assert.equal(await evaluate(`document.querySelectorAll('.coding-computer-card .device-edit').length`), 0, 'the remote host cannot rename this Windows app');
  assert.match(await evaluate(`document.querySelector('.control-devices li:first-child').textContent`), /Windows PC 2This device · Active/);
  await writeFile(path.join(output, 'combined-device-menu.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  connection.view.presence.controllerId = 'desktop'; connection.view.presence.readOnly = true; publishConnection();
  await until(() => evaluate(`document.querySelector('.coding-computer-card .device-title').textContent.includes('Active')`));
  assert.doesNotMatch(await evaluate(`document.querySelector('.coding-computer-card').textContent`), /This device/);
  connection.view.presence.daemonConnected = false; publishConnection();
  await until(() => evaluate(`(${computerReachability}) === 'Unavailable through relay'`));
  assert.equal(await evaluate(`document.querySelectorAll('.control-devices li').length`), 3, 'service disconnect does not duplicate the host app');
  connection.view.presence.daemonConnected = true;
  connection.view.presence.devices.push({ id: 'another-mac', name: 'Mac mini', kind: 'desktop', connected: true, localComputerId: 'another-computer' });
  publishConnection();
  await until(() => evaluate(`document.querySelectorAll('.control-devices li').length === 4`));
  assert.match(await evaluate(`document.querySelector('.control-devices li:last-child').textContent`), /Mac mini/, 'a different computer with the same name stays visible');
  connection.view.device = originalDevice;
  Object.assign(connection.view.presence, { deviceId: 'desktop', controllerId: 'ipad', devices: originalRoster });
  delete connection.view.presence.automaticControl;
  connection.view.localComputerId = 'different-computer'; publishConnection();
  await until(() => evaluate(`document.querySelectorAll('.control-devices li').length === 3`));
  assert.equal(await evaluate(`document.querySelectorAll('.control-devices li').length`), 3, 'same display name never establishes local identity');
  connection.view.localComputerId = 'fixture-computer'; publishConnection();
  await until(() => evaluate(`document.querySelectorAll('.control-devices li').length === 2`));
  assert.match(await evaluate(`document.querySelector('.coding-computer-card').textContent`), /This device/);
  assert.equal(await evaluate(`document.querySelector('.coding-computer-card .device-title').textContent`), 'Mac miniThis device');
  assert.equal(await evaluate(computerReachability), 'Connected through relay');
  assert.equal(await evaluate(`(() => {const el=document.querySelector('.computer-description');return el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1})()`), true, 'host description fits one line');
  assert.equal(await evaluate(`(() => {const el=document.querySelector('.device-title');const edit=el.querySelector('.device-edit');return el.getBoundingClientRect().height <= Math.max(parseFloat(getComputedStyle(el).lineHeight), edit?.getBoundingClientRect().height ?? 0) + 1})()`), true, 'device name, local identity and rename action share a row');
  assert.match(await evaluate(`document.querySelector('.control-devices').textContent`), /iPad.*iPhone/s);
  await hover('.coding-computer-card');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.device-edit')).opacity`), '1');
  await click('.device-edit');
  await evaluate(`document.querySelector('#control-device-name').focus(); document.querySelector('#control-device-name').select()`);
  await call('Input.insertText', { text: 'Office Mac' });
  await click('.device-rename .primary-button');
  await until(() => connection.view.device.name === 'Office Mac').catch(async error => { console.error('Rename state', connection.view.device, await evaluate(`document.querySelector('.computer-badge').textContent`)); throw error; });
  if (!await evaluate(`Boolean(document.querySelector('.control-devices'))`)) await click('.computer-badge .popover-trigger');
  await until(() => evaluate(`document.querySelector('.coding-computer-card strong')?.textContent === 'Office Mac'`));
  await writeFile(path.join(output, 'device-menu.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await click('.computer-devices > .primary-button');
  await until(() => evaluate(`document.querySelector('.computer-badge').classList.contains('control-moved')`));
  assert.equal(await evaluate(`document.querySelector('.computer-badge-name').textContent`), 'Office Mac', 'the active desktop keeps its manually chosen name');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.computer-badge .popover-trigger'), '::after').animationName`), 'control-shimmer');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.computer-badge .popover-trigger'), '::after').display`), 'none');
  await call('Emulation.setEmulatedMedia', { features: [] });
  if (await evaluate(`Boolean(document.querySelector('.control-devices'))`)) await click('.computer-badge .popover-trigger');
  connection.view.connected = false; publishConnection();
  await until(() => evaluate(`!document.querySelector('.computer-badge').classList.contains('control-moved')`));
  await click('.computer-badge .popover-trigger');
  assert.equal(await evaluate(`document.querySelectorAll('.computer-devices .device-edit').length`), 0, 'offline devices do not offer inline rename');
  await click('.computer-badge .popover-trigger');
  connection.view.connected = true; publishConnection();
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await evaluate(`document.querySelector('.computer-badge').classList.contains('control-moved')`), false, 'reconnect must not announce a new transfer');
  console.log('PASS: named device roster, quiet hairline rows, hover rename, confirmed transfer and reduced-motion feedback.');
  // Exercise the factory defaults against active work and worktree creation.
  const originalSnapshot = workbench.snapshot;
  const auroraSnapshot = structuredClone(originalSnapshot);
  // These status changes exist only in the fixture. A background catalog read
  // would republish the real, idle workbench over the simulated running turn.
  for (const workspace of auroraSnapshot.workspaces) delete workspace.modelScope;
  const activeAuroraWorkspace = auroraSnapshot.workspaces.find(workspace => workspace.id === auroraSnapshot.activeId);
  const publishAurora = snapshot => {
    // Reloading Settings can advance the workbench revision during this scenario.
    const current = { ...snapshot, revision: workbench.snapshot.revision };
    for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'snapshot', snapshot: current })}\n\n`);
  };
  await checkWorktreeActivity({ call, evaluate, click, until, clients, snapshot: auroraSnapshot, publish: publishAurora, output });
  // Attention styling must not carry over into ordinary work or a queued follow-up.
  for (const status of ['failed', 'interrupted', 'needs-approval', 'running', 'idle']) {
    activeAuroraWorkspace.status = status;
    activeAuroraWorkspace.hasActiveTurn = status === 'running' || status === 'needs-approval';
    publishAurora(auroraSnapshot);
    const attention = ['failed', 'interrupted', 'needs-approval'].includes(status);
    await until(() => evaluate(`document.querySelector('.workspace-row.selected')?.classList.contains('has-status') === ${attention}`));
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.workspace-row.selected .worktree-title')).fontWeight`), attention ? '600' : '400');
    const iconColor = await evaluate(`getComputedStyle(document.querySelector('.workspace-row.selected .workspace-icon')).color`);
    assert.equal(iconColor === 'rgb(223, 191, 129)', attention, `the worktree icon is yellow exactly while the row is highlighted (${status})`);
    if (status === 'needs-approval' || status === 'idle') await writeFile(path.join(output, `worktree-icon-${status}.png`), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  }
  await click('.repository-group:first-child .repository-toggle');
  for (const [status, attention] of [['failed', true], ['running', false], ['idle', false]]) {
    activeAuroraWorkspace.status = status; publishAurora(auroraSnapshot);
    await until(() => evaluate(`document.querySelector('.repository-group:first-child .repository-toggle')?.classList.contains('has-status') === ${attention}`)).catch(async error => {
      console.error('Collapsed state', status, await evaluate(`document.querySelector('.workspace-list').innerHTML`)); throw error;
    });
  }
  await click('.repository-group:first-child .repository-toggle');
  await click('.composer-editor');
  console.log('PASS: sidebar attention clears for running/idle turns, including collapsed repositories; approval, failure and interruption remain highlighted.');
  activeAuroraWorkspace.hasActiveTurn = true; activeAuroraWorkspace.status = 'running';
  publishAurora(auroraSnapshot);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await evaluate(`document.querySelectorAll('.aurora-curtain').length`), 0, 'regular coding and thinking do not animate a green aurora by default');
  activeAuroraWorkspace.preparing = true; publishAurora(auroraSnapshot);
  await until(() => evaluate(`document.querySelector('.chat-aurora')?.dataset.variant === 'create'`));
  assert.equal(await evaluate(`document.querySelectorAll('.aurora-curtain').length`), 3, 'gold creation aurora remains enabled by default');
  publishAurora(originalSnapshot);
  await until(() => evaluate(`!document.querySelector('.chat-aurora')?.dataset.variant`));
  const worker = workers[0];
  const workerRow = '.repository-group:first-child .workspace-row:has([aria-label^="Archive Sidebar navigation"])';
  const workerButton = `${workerRow} .workspace-select`;
  const workerStatus = () => evaluate(`document.querySelector('${workerButton}')?.getAttribute('aria-label')`);
  const warning = `${workerRow} .workspace-turn-warning`;
  const emitTurn = (requestId, frame) => receive({ type: 'frame', frame: { requestId, ...frame } });
  const begin = requestId => {
    emitTurn(requestId, { seq: 1, type: 'accepted', scope: { kind: 'code', repoId: worker.repoId, workerId: worker.workerId, mode: 'worktree' } });
    emitTurn(requestId, { seq: 2, type: 'queue_state', state: 'running' });
  };
  const errorMessage = 'API Error: Unable to connect to API (EPROTO)';
  for (const [index, message] of [errorMessage, 'Claude is busy right now. Try again in a minute.'].entries()) {
    const requestId = `01900000-0001-7000-8000-00000000000${index}`;
    begin(requestId);
    emitTurn(requestId, { seq: 3, type: 'delta', text: message });
    await until(async () => (await workerStatus())?.includes('Working'));
    assert.equal(await evaluate(`document.querySelector('.workspace-turn-warning') === null`), true);
    emitTurn(requestId, { seq: 4, type: 'error', provider: 'claude', kind: 'busy', message });
    await until(async () => (await workerStatus())?.includes('Provider error stopped the turn'));
    assert.equal(await evaluate(`document.querySelectorAll('.workspace-turn-warning').length`), 1);
    assert.equal(await evaluate(`!!document.querySelector('${warning}') && !document.querySelector('${workerRow}').classList.contains('selected')`), true);
  }
  await hover(workerButton);
  assert.equal(await evaluate(`(() => {
    const icon = document.querySelector('${warning}').getBoundingClientRect();
    return icon.width === 14 && document.elementFromPoint(icon.x + 7, icon.y + 7)?.closest('.workspace-select') === document.querySelector('${workerButton}');
  })()`), true, 'hover actions do not cover the warning or intercept navigation');
  const repositoryToggle = '.repository-group:first-child .repository-toggle';
  await click(repositoryToggle);
  await until(() => evaluate(`document.querySelector('${repositoryToggle}').getAttribute('aria-label')?.includes('Sidebar navigation and archive controls: Provider error stopped the turn')`));
  await click(repositoryToggle);
  await until(() => evaluate(`!!document.querySelector('${warning}')`));
  await evaluate(`document.querySelector('${workerButton}').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(() => workbench.snapshot.activeId === sourceWorkspace.id);
  await until(() => evaluate(`!!document.querySelector('.workspace-row.selected .workspace-turn-warning')`));
  const recovery = '01900000-0001-7000-8000-000000000002';
  begin(recovery);
  await until(async () => (await workerStatus())?.includes('Working'));
  assert.equal(await evaluate(`document.querySelector('.workspace-turn-warning') === null`), true);
  emitTurn(recovery, { seq: 3, type: 'done', text: `The earlier failure was "${errorMessage}".` });
  await until(async () => (await workerStatus())?.includes('Idle'));
  assert.equal(await evaluate(`document.querySelector('.workspace-turn-warning') === null`), true);
  await click('.repository-group:first-child .workspace-row:first-child .workspace-select');
  await until(() => workbench.snapshot.activeId === originalWorkspace);
  console.log('PASS: terminal provider errors mark only their worktree, and running and recovered turns clear the warning.');
  const action = label => `[aria-label="${label}"]`;
  const archive = action('Archive Sidebar navigation and archive controls');
  const row = '.repository-group:first-child .repository-row';
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await until(() => evaluate(`document.querySelectorAll('.repository-group').length === 2`));
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.main-branch > span')].map(node => node.textContent)`), ['dev', 'feature/a-long-working-branch-name'], 'Main labels use each repository branch');
  assert.equal(await evaluate(`!!document.querySelector('.titlebar .repository-requests-entry') && !document.querySelector('.sidebar .repository-requests-entry')`), true, 'Requests stays in the titlebar rather than occupying a sidebar row');
  assert.ok(await evaluate(`(() => { const request=document.querySelector('.repository-requests-entry').getBoundingClientRect(), devices=document.querySelector('.computer-badge .popover-trigger').getBoundingClientRect(); return request.right < devices.left && Math.abs(request.height-devices.height) < 1 && Math.abs(request.top-devices.top) < 1; })()`), 'Requests and connected devices share the titlebar control geometry');
  await writeFile(path.join(output, 'sidebar-rows.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await until(() => evaluate(`document.querySelector('.repository-avatar img')?.naturalWidth > 0`));
  assert.equal(avatarRequests[0].url, 'https://github.com/example-owner.png?size=40', 'avatar follows the actual remote owner, not the configured repository label');
  assert.equal(avatarRequests.some(request => Object.keys(request.headers).some(key => key.toLowerCase() === 'referer')), false, 'avatar requests do not disclose the app or repository URL');
  assert.equal(await evaluate(`Boolean(document.querySelector('.repository-group:nth-child(2) .repository-avatar svg'))`), true, 'local repository keeps its folder icon');
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Close Main in lucidity"]'))`), false);
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Close Main in ${longRepoName}"]'))`), true);
  assert.equal(await evaluate(`!!document.querySelector('.titlebar :is([aria-label="Main settings"], [aria-label="Worktree settings"])')`), false);
  const captureSettings = async name => writeFile(path.join(output, `${name}.png`), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  const settingsMenuItem = '.worktree-context-menu button:last-child';
  const cancelSettings = 'dialog.worktree-settings footer .quiet-button';
  const mainMenu = action('More actions for Main in lucidity');
  await click(mainMenu);
  await until(() => evaluate(`document.activeElement.textContent === 'Settings'`));
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map(item => item.textContent)`), ['Settings']);
  await captureSettings('main-settings-menu');
  await click(settingsMenuItem);
  await until(() => evaluate(`document.querySelector('dialog.worktree-settings h2')?.textContent === 'Main settings'`));
  await click(cancelSettings);
  await until(() => evaluate(`!document.querySelector('dialog.worktree-settings') && document.activeElement.matches('${mainMenu}')`));
  const otherMain = `.repository-group:nth-child(2) .workspace-select`;
  await click(otherMain, 'right');
  await click(settingsMenuItem);
  await until(() => evaluate(`document.querySelector('dialog.worktree-settings .settings-path code')?.textContent.includes('${longRepoName}')`));
  await click(cancelSettings);
  assert.equal(workbench.snapshot.activeId, originalWorkspace, 'Main settings with no worktrees preserves selection');

  await click('.composer-editor');
  await call('Input.insertText', { text: 'Settings leave this draft alone' });
  savedModels.set(workers[0].workerId, { provider: 'claude', model: 'sonnet', effort: 'high' });
  await click(action('More actions for Sidebar navigation and archive controls'));
  await until(() => evaluate(`!!document.querySelector('${settingsMenuItem}')`));
  await captureSettings('worktree-settings-menu');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End' });
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Settings');
  await click(settingsMenuItem);
  await until(() => evaluate(`document.querySelector('dialog.worktree-settings .model-field select')?.value === 'sonnet' && !document.querySelector('dialog.worktree-settings .primary-button').disabled`));
  assert.ok(modelRequests.some(request => request.context.workerId === workers[0].workerId), 'the dialog loads the worktree catalog');
  await captureSettings('targeted-worktree-settings');
  await click('dialog.worktree-settings .primary-button');
  await until(() => evaluate(`!document.querySelector('dialog.worktree-settings')`));
  assert.equal(commands.findLast(command => command.action === 'save-model-settings')?.workerId, workers[0].workerId);
  assert.equal(workbench.snapshot.activeId, originalWorkspace, 'saving inactive workspace settings keeps Main selected');
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Settings leave this draft alone');
  await click('.composer-editor');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 4, windowsVirtualKeyCode: 65 });
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await until(() => evaluate(`!document.querySelector('.composer-editor').getAttribute('data-draft')`));
  console.log('PASS: Main and inactive worktree menus open and save the targeted settings without switching or replacing the draft.');
  const dragRow = async (from, to, after = true) => {
    await evaluate(`(() => { window.sidebarDrag = new DataTransfer(); document.querySelector(${JSON.stringify(from)}).dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.sidebarDrag })); })()`);
    await evaluate(`(() => { const target = document.querySelector(${JSON.stringify(to)}), box = target.getBoundingClientRect(); target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.sidebarDrag, clientY: box.top + box.height * ${after ? 0.8 : 0.2} })); })()`);
    await evaluate(`(() => { const target = document.querySelector(${JSON.stringify(to)}), box = target.getBoundingClientRect(); target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.sidebarDrag, clientY: box.top + box.height * ${after ? 0.8 : 0.2} })); })()`);
    await evaluate(`document.querySelector(${JSON.stringify(from)})?.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.sidebarDrag }))`);
  };
  const repoOrder = `[...document.querySelectorAll('.repository-toggle .repository-name')].map(node => node.textContent)`;
  await evaluate(`(() => {
    const setImage = DataTransfer.prototype.setDragImage, animate = Element.prototype.animate;
    window.sidebarAnimations = [];
    DataTransfer.prototype.setDragImage = function(node, x, y) {
      window.sidebarDragImage = { group: node.classList.contains('repository-group'), rows: node.querySelectorAll('.workspace-row').length };
      return setImage.call(this, node, x, y);
    };
    Element.prototype.animate = function(frames, options) {
      if (this.matches('.repository-group, .workspace-motion')) window.sidebarAnimations.push(options.duration);
      return animate.call(this, frames, options);
    };
  })()`);
  // Start the repository drag with real mouse input, then let Chrome deliver the drop.
  const dragPoints = await evaluate(`(() => { const boxes = [document.querySelector('.repository-toggle'), document.querySelectorAll('.repository-group')[1]].map(node => node.getBoundingClientRect()); return boxes.map(box => ({ x: box.left + 55, y: box.top + box.height * 0.8 })); })()`);
  await call('Input.setInterceptDrags', { enabled: true });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...dragPoints[0] });
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...dragPoints[0] });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: dragPoints[0].x + 12, y: dragPoints[0].y + 12 });
  await until(() => interceptedDrag);
  await until(() => evaluate(`Boolean(document.querySelector('.repository-group[data-sidebar-dragging]'))`));
  assert.deepEqual(await evaluate('window.sidebarDragImage'), { group: true, rows: 2 }, 'drag image includes the entire expanded repository');
  assert.equal(await evaluate(`document.querySelector('.repository-group[data-sidebar-dragging] .repository-name').textContent`), 'lucidity');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.repository-group[data-sidebar-dragging] .repository-row')).opacity`), '0', 'the source is an empty placeholder, not a second copy');
  await writeFile(path.join(output, 'repository-block-drag.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  for (const type of ['dragEnter', 'dragOver']) await call('Input.dispatchDragEvent', { type, ...dragPoints[1], data: interceptedDrag });
  assert.deepEqual(await evaluate(repoOrder), [longRepoName, 'lucidity'], 'groups preview their new positions before the drop');
  assert.ok(await evaluate('window.sidebarAnimations.includes(200)'), 'surrounding groups animate into position');
  assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('workbench')).repositoryOrder`), [], 'preview does not persist before drop');
  await until(() => evaluate(`[...document.querySelectorAll('.repository-group')].every(node => node.getAnimations().every(animation => animation.playState === 'finished'))`));
  const dropPoint = await evaluate(`(() => { const box = document.querySelector('.repository-group[data-sidebar-dragging]').getBoundingClientRect(); return { x: box.left + 55, y: box.top + 10 }; })()`);
  await call('Input.dispatchDragEvent', { type: 'dragOver', ...dropPoint, data: interceptedDrag });
  await call('Input.dispatchDragEvent', { type: 'drop', ...dropPoint, data: interceptedDrag });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...dropPoint });
  await call('Input.setInterceptDrags', { enabled: false });
  assert.deepEqual(await evaluate(repoOrder), [longRepoName, 'lucidity']);
  await call('Page.reload');
  await until(() => evaluate(`document.querySelectorAll('.repository-group').length === 2`));
  assert.deepEqual(await evaluate(repoOrder), [longRepoName, 'lucidity'], 'repository order survives a renderer reload');
  await evaluate(`document.querySelector('.repository-group:nth-child(2) .repository-toggle').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  assert.deepEqual(await evaluate(repoOrder), ['lucidity', longRepoName]);
  await until(() => evaluate(`document.querySelectorAll('.repository-group')[0].getAnimations().every(animation => animation.playState === 'finished')`));
  // Cancellation restores the saved order, including when motion is disabled.
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evaluate(`(() => { window.sidebarDrag = new DataTransfer(); document.querySelector('.repository-toggle').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.sidebarDrag })); })()`);
  await evaluate(`(() => { const target = document.querySelectorAll('.repository-group')[1], box = target.getBoundingClientRect(); target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.sidebarDrag, clientY: box.bottom - 2 })); })()`);
  assert.deepEqual(await evaluate(repoOrder), [longRepoName, 'lucidity']);
  assert.equal(await evaluate(`[...document.querySelectorAll('.repository-group')].flatMap(node => node.getAnimations()).filter(animation => animation.playState === 'running').length`), 0);
  await evaluate(`document.querySelector('.repository-group[data-sidebar-dragging] .repository-toggle').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.sidebarDrag }))`);
  assert.deepEqual(await evaluate(repoOrder), ['lucidity', longRepoName], 'cancel restores the saved order');
  assert.equal(await evaluate(`document.querySelectorAll('[data-sidebar-dragging]').length`), 0);
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const mainSelect = '.repository-group:first-child .workspace-select[aria-label^="Main,"]';
  const workerSelect = '.workspace-select[aria-label^="Sidebar navigation"]';
  const selectedBeforeReorder = await evaluate(`document.querySelector('.workspace-select[aria-current="page"]').getAttribute('aria-label')`);
  await dragRow(mainSelect, workerSelect);
  assert.match(await evaluate(`document.querySelector('.repository-group:first-child .workspace-select').getAttribute('aria-label')`), /^Sidebar navigation and archive controls,/);
  await call('Page.reload');
  await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(workerSelect)}))`));
  assert.match(await evaluate(`document.querySelector('.repository-group:first-child .workspace-select').getAttribute('aria-label')`), /^Sidebar navigation and archive controls,/);
  assert.equal(await evaluate(`document.querySelector('.workspace-select[aria-current="page"]').getAttribute('aria-label')`), selectedBeforeReorder, 'reordering does not select another conversation');
  await dragRow(workerSelect, '.repository-group:nth-child(2) .workspace-select');
  assert.equal(await evaluate(`document.querySelectorAll('.repository-group:nth-child(2) .workspace-select').length`), 1, 'worktrees cannot move into another repository');
  await evaluate(`document.querySelector(${JSON.stringify(mainSelect)}).focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 });
  assert.ok(await evaluate(`document.querySelector('.repository-group:first-child .workspace-select').getAttribute('aria-label').startsWith('Main,')`));
  console.log('PASS: repository and worktree drag order persists across reloads, keyboard reordering works, selection is preserved, and cross-repository drops are rejected.');
  await hover('.composer-editor');
  const columnInput = '.chat-column-input';
  const composerWidth = () => evaluate(`Math.round(document.querySelector('.chat-panel .composer').getBoundingClientRect().width)`);
  const panelWidth = () => evaluate(`Math.round(document.querySelector('.chat-panel').getBoundingClientRect().width)`);
  const enterColumn = async text => {
    await evaluate(`(() => { const input = document.querySelector('${columnInput}'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };
  assert.equal(await composerWidth(), 836, 'the default column is unchanged at this window size');
  assert.equal(await evaluate(`(() => { const input = document.querySelector('${columnInput}').getBoundingClientRect(), panel = document.querySelector('.chat-panel').getBoundingClientRect(), box = document.querySelector('.chat-panel .composer-input').getBoundingClientRect(); return input.right <= panel.right && input.bottom <= panel.bottom && input.top >= box.bottom; })()`), true, 'the width field sits in the bottom right corner below the composer');
  await enterColumn('700');
  assert.equal(await composerWidth(), 756, 'a saved width sets the column');
  assert.equal(await evaluate(`localStorage.getItem('lucidity.chat-column.v1')`), '700');
  await enterColumn('12.5');
  assert.equal(await composerWidth(), 756, 'invalid input is ignored');
  await enterColumn('9000');
  assert.equal(await evaluate(`localStorage.getItem('lucidity.chat-column.v1')`), '1800', 'out of range values are clamped');
  assert.ok(await composerWidth() <= await panelWidth(), 'the column never exceeds the pane');
  await writeFile(path.join(output, 'chat-column-wide.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await enterColumn('');
  assert.equal(await evaluate(`localStorage.getItem('lucidity.chat-column.v1')`), null, 'an empty field returns to the automatic width');
  assert.equal(await composerWidth(), 836);
  await hover('.composer-editor');
  const longRow = '.repository-group:nth-child(2) .repository-row';
  const repoGeometry = () => evaluate(`(() => {
    const row = document.querySelector('${longRow}');
    const toggle = row.querySelector('.repository-toggle');
    const name = toggle.querySelector('.repository-name');
    return { rowRight: row.getBoundingClientRect().right, toggleRight: toggle.getBoundingClientRect().right,
      title: toggle.title, textWidth: name.clientWidth, fullWidth: name.scrollWidth };
  })()`);
  const restingRepo = await repoGeometry();
  assert.ok(restingRepo.rowRight - restingRepo.toggleRight <= 5, 'hidden actions do not reserve any label width');
  assert.equal(restingRepo.textWidth, restingRepo.fullWidth, 'the full repository name fits at the default sidebar width');
  assert.equal(restingRepo.title, `fixture/${longRepoName}`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${longRow} .repository-inbox-button')).pointerEvents`), 'none');
  const lead = state => evaluate(`(() => { const row = document.querySelector('${longRow}'); return { chevron: getComputedStyle(row.querySelector('.repository-chevron')).opacity, avatar: getComputedStyle(row.querySelector('.repository-lead > .repository-avatar')).opacity, expanded: row.querySelector('.repository-toggle').getAttribute('aria-expanded') }; })()`);
  assert.deepEqual(await lead(), { chevron: '0', avatar: '1', expanded: 'true' }, 'the logo shows and the chevron is hidden until hover');
  await writeFile(path.join(output, 'repository-name-idle.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await hover(longRow);
  assert.deepEqual(await repoGeometry(), restingRepo, 'hover overlays the label without reflow');
  assert.deepEqual(await lead(), { chevron: '1', avatar: '0', expanded: 'true' }, 'the chevron replaces the logo on hover without changing aria-expanded');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${longRow} .repository-inbox-button')).opacity`), '1');
  await writeFile(path.join(output, 'repository-name-hover.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await hover('.composer-editor');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row} .sidebar-row-actions')).opacity`), '0');
  const before = await evaluate(`document.querySelector('${row}').getBoundingClientRect().width`);
  await hover(row);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row} .sidebar-row-actions')).opacity`), '1');
  assert.equal(await evaluate(`document.querySelector('${row} .repository-toggle').title`), 'fixture/lucidity', 'repository tooltip keeps the owner without reorder instructions');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(workerSelect)}).title`), 'Sidebar navigation and archive controls', 'worktree tooltip reveals the full name without generated identifiers or repeated metadata');
  assert.equal(await evaluate(`document.querySelector('${row}').getBoundingClientRect().width`), before);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${row} .repository-inbox-button, ${row} .icon-button')].map(button => button.getAttribute('aria-label'))`), ['Close lucidity', 'New Orchestrator in lucidity', 'Requests for lucidity']);
  await hover(action('New Orchestrator in lucidity'));
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('${row}')).backgroundColor`), 'rgba(0, 0, 0, 0)', 'plus shares the full row hover');
  for (const [width, zoom] of [[1280, 1], [1000, 1.3]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await evaluate(`document.body.style.zoom = ${zoom}; document.querySelector('.workbench').style.setProperty('--sidebar-width', '180px')`);
    await hover(row);
    assert.equal(await evaluate(`(() => { const list=document.querySelector('.workspace-list'); return list.scrollWidth <= list.clientWidth; })()`), true, 'sidebar never overflows');
    assert.ok(await evaluate(`(() => { const name = document.querySelector('${longRow} .repository-name'); return name.scrollWidth > name.clientWidth; })()`), 'long repository names only truncate when the sidebar is too narrow');
    assert.ok(await evaluate(`(() => { const heading=document.querySelector('.repository-heading'); return heading.scrollWidth <= heading.clientWidth; })()`), 'Repositories controls fit the narrow sidebar');
    assert.ok(await evaluate(`(() => { const branch=document.querySelector('.repository-group:nth-child(2) .main-branch > span'); return branch.scrollWidth > branch.clientWidth && branch.getBoundingClientRect().width > 8; })()`), 'long branches truncate without hiding Main');
    assert.ok(await evaluate(`document.querySelector('.repository-group:nth-child(2) .workspace-select').title.includes('feature/a-long-working-branch-name')`), 'the complete branch remains available in the tooltip');
    assert.equal(await evaluate(`(() => { const row=document.querySelector('${row}').getBoundingClientRect(); return [...document.querySelectorAll('${row} button')].every(button => {const box=button.getBoundingClientRect(); return box.x>=row.x && box.right<=row.right+1 && box.width>20;}); })()`), true);
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.body.style.zoom = 1; document.querySelector('.workbench').style.setProperty('--sidebar-width', '250px')`);
  await hover('.composer-editor');
  await evaluate(`document.querySelector('${row} .repository-toggle').focus()`);
  await call('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
  await call('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Close lucidity');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row} .sidebar-row-actions')).opacity`), '1');
  const image = await call('Page.captureScreenshot', {format:'png'});
  await writeFile(path.join(output, 'repository-hover.png'), Buffer.from(image.data, 'base64'));

  // Closing a background project must not change the selected conversation or send a command.
  await click('.composer-editor'); await call('Input.insertText', {text:'Retain this draft'});
  const count = commands.length;
  await click(action(`Close Main in ${longRepoName}`));
  await until(() => evaluate(`document.querySelectorAll('.repository-group').length === 1`));
  assert.equal(commands.length, count);
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Retain this draft');
  await click(action('Close lucidity'));
  await until(() => evaluate(`Boolean(document.querySelector('.welcome'))`));
  await call('Page.reload');
  await until(() => evaluate(`Boolean(document.querySelector('.welcome'))`));
  assert.equal(await evaluate(`document.querySelectorAll('.repository-group').length`), 0, 'closed projects stay closed after reload');
  await click(action('Open repository'));
  await until(() => evaluate(`Boolean(document.querySelector('.repository-results button'))`));
  await click('.repository-results button');
  await until(() => evaluate(`Boolean(document.querySelector('.composer-editor'))`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Retain this draft');
  assert.equal(await evaluate(`document.querySelectorAll('.repository-group').length`), 1);
  assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(archive)}))`), true, 'close preserves worktrees');

  // Archive from a background row must not select that worktree, even on failure.
  const worktreeLayout = () => evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(archive)}).closest('.workspace-row');
    const actions = row.querySelector('.sidebar-row-actions');
    const label = row.querySelector('.workspace-select').getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    const overlay = actions.getBoundingClientRect();
    return { labelWidth: label.width, unusedRight: bounds.right - label.right,
      height: bounds.height, overlayHeight: overlay.height, right: bounds.right - overlay.right,
      position: getComputedStyle(actions).position, blur: getComputedStyle(actions, '::before').backdropFilter,
      mask: getComputedStyle(actions, '::before').maskImage,
      overlayColor: getComputedStyle(actions, '::before').backgroundColor,
      overlayImage: getComputedStyle(actions, '::before').backgroundImage,
      labelMask: getComputedStyle(row.querySelector('.worktree-title')).maskImage };
  })()`);
  await hover('.composer-editor');
  const restingLayout = await worktreeLayout();
  assert.ok(restingLayout.unusedRight <= 5, 'hidden controls leave the label the full row width');
  assert.equal(restingLayout.labelMask, 'none', 'the resting label uses its full width');
  await hover(archive);
  const hoveredLayout = await worktreeLayout();
  assert.equal(hoveredLayout.labelWidth, restingLayout.labelWidth, 'hover overlays controls without shortening the label');
  assert.equal(hoveredLayout.position, 'absolute');
  assert.equal(hoveredLayout.overlayHeight, hoveredLayout.height, 'overlay covers the full row height');
  assert.equal(hoveredLayout.right, 0, 'overlay sits at the right edge');
  assert.match(hoveredLayout.blur, /blur/);
  assert.match(hoveredLayout.mask, /linear-gradient/);
  assert.equal(hoveredLayout.overlayColor, 'rgba(255, 255, 255, 0.03)', 'hover actions use the white sidebar highlight');
  assert.equal(hoveredLayout.overlayImage, 'none', 'hover actions do not add a dark gradient over the row');
  assert.match(hoveredLayout.labelMask, /linear-gradient/, 'the label fades before the hover buttons so their icons remain readable');
  const capture = await call('Page.captureScreenshot', {format:'png'});
  await writeFile(path.join(output, 'worktree-hover.png'), Buffer.from(capture.data, 'base64'));
  await click(archive);
  await until(() => !!finishArchive);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(archive)}).disabled`), true);
  assert.equal(await evaluate(`document.querySelector('.workspace-select[aria-current="page"] .main-worktree-label > span').textContent`), 'Main');
  assert.equal(await evaluate(`document.querySelector('.chat-aurora')?.dataset.variant ?? null`), null, 'background archive does not glow on Main');
  finishArchive(); finishArchive = undefined;
  await until(() => evaluate(`Boolean(document.querySelector('.error-toast'))`));
  assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(archive)}))`), true);
  await click(action('Dismiss message'));
  await click('.workspace-select[aria-label^="Sidebar navigation and archive controls,"]');
  await until(() => evaluate(`document.querySelector('.workspace-select[aria-current="page"]').textContent === 'Sidebar navigation and archive controls'`));
  await hover('.composer-editor');
  const worktreeActionsOpacity = () => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(archive)}).parentElement).opacity`);
  await until(async () => await worktreeActionsOpacity() === '0');
  assert.equal(await evaluate(`document.activeElement.classList.contains('workspace-select')`), true, 'mouse focus remains on the selected row without pinning its actions');
  await call('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9});
  await call('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9});
  await until(async () => await worktreeActionsOpacity() === '1');
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'More actions for Sidebar navigation and archive controls');
  await click(archive); await until(() => !!finishArchive);
  await until(() => evaluate(`document.querySelector('.chat-aurora')?.dataset.variant === 'archive'`));
  const selected = workbench.snapshot.workspaces.find(workspace => workspace.id === workbench.snapshot.activeId);
  assert.equal(selected.canSend, false);
  await assert.rejects(workbench.call('send', { workspaceId: selected.id, text: 'Do not race archiving' }), /being archived/);
  finishArchive(); finishArchive = undefined;
  await until(() => evaluate(`Boolean(document.querySelector('.error-toast'))`));
  await until(() => evaluate(`!document.querySelector('.chat-aurora')?.dataset.variant`));
  await click(action('Dismiss message'));
  rejectArchive = false;
  loseArchiveReply = true;
  await click(archive); await until(() => !!finishArchive);
  await until(() => evaluate(`document.querySelector('.chat-aurora')?.dataset.variant === 'archive'`));
  assert.equal(await evaluate(`document.querySelectorAll('.workspace-exit').length`), 0, 'pending archive keeps its row');
  finishArchive(); finishArchive = undefined;
  await until(() => evaluate(`document.querySelector('.composer-footnote')?.textContent.includes('Doctor')`));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(archive)}).disabled`), true, 'uncertain archive stays visible and cannot be repeated');
  assert.equal(await evaluate(`Boolean(document.querySelector('.error-toast'))`), false);
  workers[0].state = 'archived';
  await until(() => evaluate(`Boolean(document.querySelector('.workspace-exit'))`));
  assert.equal(await evaluate(`document.querySelector('.workspace-exit').inert`), true);
  await evaluate(`document.querySelector('.workspace-exit').getAnimations({subtree:true}).forEach(animation => { animation.pause(); animation.currentTime = 220; })`);
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('.workspace-exit .workspace-row')).transform`), 'none');
  await writeFile(path.join(output, 'worktree-falling.png'), Buffer.from((await call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
  await until(() => evaluate(`!document.querySelector(${JSON.stringify(archive)})`));
  assert.equal(await evaluate(`Boolean(document.querySelector('.error-toast'))`), false, 'Doctor confirms a lost archive reply without a timeout toast');
  assert.equal(commands.filter(command => command.action === 'archive').length, 3, 'only the two rejected attempts and explicit retry were sent');
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Close Main in lucidity"]'))`), true);
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Retain this draft');
  connection.view.presence.runtime = { protocol: 1, features: ['worktree-roles'], permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
    providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } };
  workbench.reconcile();
  await until(() => evaluate(`!document.querySelector('[aria-label="New Orchestrator in lucidity"]').disabled`));
  await click(action('New Orchestrator in lucidity'));
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Archive Worktree 2"]'))`));
  assert.equal(await evaluate(`document.querySelector('.repository-toggle').getAttribute('aria-expanded')`), 'true');
  assert.equal(await evaluate(`document.querySelector('.workspace-select[aria-current="page"]').textContent`), 'Worktree 2');
  assert.deepEqual(commands.filter(command => command.action === 'create-role').map(({ orchestrationMode }) => orchestrationMode), ['orchestrator']);
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="New Worker for Worktree 2"]'))`), true, 'the new worktree is an Orchestrator');
  // The person switches it to Agent in its composer; the rest of this fixture renames an Agent worktree.
  for (const role of createdRoles.values()) role.mode = 'direct';
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('[aria-label="New Worker for Worktree 2"]')`));
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Close Main in lucidity"]'))`), false);
  await click('.repository-group:first-child .repository-toggle');
  const activeBeforeAgent = workbench.snapshot.activeId;
  workers.push({ ...workers[1], workerId: '01900000-0000-7000-8000-000000000099', title: 'Agent-created worktree', shortName: 'Worktree 44' });
  await workbench.refresh();
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Archive Agent-created worktree"]'))`));
  assert.equal(workbench.snapshot.activeId, activeBeforeAgent, 'agent creation does not steal selection');
  assert.equal(workbench.snapshot.workspaces.find(workspace => workspace.name === 'Agent-created worktree')?.shortName, 'Worktree 44');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Archive Agent-created worktree"]').closest('.workspace-row').querySelector('.workspace-select').title`), 'Agent-created worktree');
  assert.equal(await evaluate(`document.querySelector('.repository-toggle').getAttribute('aria-expanded')`), 'true');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Archive Agent-created worktree"]').closest('.workspace-motion').classList.contains('workspace-enter')`), true);
  await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.workspace-enter .workspace-row')).animationName`), 'none');
  workers.at(-1).state = 'archived';
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('[aria-label="Archive Agent-created worktree"]')`));
  await call('Emulation.setEmulatedMedia', {features: []});
  console.log('PASS: acknowledged archive falls out, agent creation expands the accordion without stealing focus, reduced motion stays still.');
  workers[1].shortName = 'Worktree 2';
  workers[1].title = 'Repair message delivery';
  await workbench.refresh();
  const namedRow = `[aria-label="Archive Repair message delivery"]`;
  const namedText = `document.querySelector(${JSON.stringify(namedRow)}).closest('.workspace-row').querySelector('.worktree-descriptive-name')`;
  await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(namedRow)}))`));
  await until(() => evaluate(`${namedText}?.classList.contains('is-typing')`));
  assert.notEqual(await evaluate(`${namedText}.textContent`), 'Repair message delivery');
  await until(() => evaluate(`${namedText}.textContent === 'Repair message delivery' && !${namedText}.classList.contains('is-typing')`));
  await workbench.refresh();
  assert.equal(await evaluate(`${namedText}.classList.contains('is-typing')`), false, 'snapshot refresh does not repeat typing');
  const selectNamed = `.workspace-select[aria-label^="Repair message delivery,"]`;
  await hover(selectNamed);
  assert.notEqual(await evaluate(`getComputedStyle(${namedText}).display`), 'none', 'hover keeps the descriptive name');
  await hover('.repository-heading');
  workers[1].title = 'Worktree 2'; await workbench.refresh();
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Archive Worktree 2"]'))`));
  await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  workers[1].title = 'Repair message delivery'; await workbench.refresh();
  await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(namedRow)}))`));
  assert.equal(await evaluate(`${namedText}.textContent`), 'Repair message delivery');
  assert.equal(await evaluate(`${namedText}.classList.contains('is-typing')`), false);
  workers[1].title = 'Worktree 2'; await workbench.refresh();
  await call('Emulation.setEmulatedMedia', {features: []});
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="More actions for Worktree 2"]'))`));
  assert.equal(await evaluate(`document.querySelector('[aria-label="Rename Worktree 2"]')`), null);
  const worktreeSelect = '.workspace-select[aria-label^="Worktree 2,"]';
  await click(worktreeSelect, 'right');
  await until(() => evaluate(`document.activeElement?.getAttribute('role') === 'menuitem'`));
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await until(() => evaluate(`!document.querySelector('.worktree-context-menu')`));
  assert.match(await evaluate(`document.activeElement?.getAttribute('aria-label')`), /^Worktree 2,/);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F10', modifiers: 8 });
  await until(() => evaluate(`Boolean(document.querySelector('.worktree-context-menu'))`));
  await click('.repository-heading');
  await until(() => evaluate(`!document.querySelector('.worktree-context-menu')`));
  const moreActions = '[aria-label="More actions for Worktree 2"]';
  assert.deepEqual(await evaluate(`[...document.querySelector('${moreActions}').parentElement.querySelectorAll('.icon-button')].map(button => button.getAttribute('aria-label'))`),
    ['More actions for Worktree 2', 'Archive Worktree 2'], 'the menu icon sits before Archive, which stays last');
  await click(moreActions);
  await until(() => evaluate(`document.activeElement?.getAttribute('role') === 'menuitem'`));
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await until(() => evaluate(`!document.querySelector('.worktree-context-menu')`));
  assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label')`), 'More actions for Worktree 2', 'closing the menu returns focus to its icon');
  await click(moreActions);
  await until(() => evaluate(`Boolean(document.querySelector('.worktree-context-menu'))`));
  await click('.repository-heading');
  await until(() => evaluate(`!document.querySelector('.worktree-context-menu')`));
  await click(worktreeSelect, 'right');
  await click('.worktree-context-menu [role="menuitem"]');
  await evaluate(`(()=>{const input=document.querySelector('.rename-worktree input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Custom worktree name');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('.rename-worktree button[type="submit"]');
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Archive Custom worktree name"]')) && !document.querySelector('.rename-worktree')`));
  await until(() => evaluate(`document.querySelector('[aria-label^="Custom worktree name,"] .worktree-descriptive-name')?.textContent === 'Custom worktree name'`));
  assert.equal(workers[1].title, 'Custom worktree name');
  const autoRename = '.worktree-context-menu [role="menuitem"]:nth-child(2)';
  await click('[aria-label="More actions for Custom worktree name"]');
  await until(() => evaluate(`document.activeElement.textContent === 'Rename…'`));
  const menuKey = async (key, code) => {
    await call('Input.dispatchKeyEvent', { type:'keyDown', key, code:key, windowsVirtualKeyCode:code, ...(key === 'Enter' ? {text:'\r'} : {}) });
    await call('Input.dispatchKeyEvent', { type:'keyUp', key, code:key, windowsVirtualKeyCode:code });
  };
  await menuKey('ArrowDown', 40);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Rename automatically');
  assert.equal(await evaluate(`document.activeElement.offsetHeight`),
    await evaluate(`document.activeElement.previousElementSibling.offsetHeight`), 'both menu actions fit on one line');
  await writeFile(path.join(output, 'worktree-rename-menu.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await menuKey('Enter', 13);
  await until(() => finishNameRefresh && evaluate(`!document.querySelector('.worktree-context-menu')`));
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'More actions for Custom worktree name');
  await click('[aria-label="More actions for Custom worktree name"]');
  await until(() => evaluate(`document.querySelector('${autoRename}')?.textContent === 'Refreshing name…'`));
  assert.equal(await evaluate(`document.querySelector('${autoRename}').getAttribute('aria-disabled')`), 'true');
  await click(autoRename);
  assert.equal(commands.filter(command => command.action === 'refresh-title').length, 1);
  await menuKey('Escape', 27);
  finishNameRefresh(); finishNameRefresh = undefined;
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Archive Refine Activity"]'))`));
  await workbench.refresh();
  assert.equal(workers[1].title, 'Refine Activity');
  assert.equal(commands.filter(command => command.action === 'refresh-title').length, 1);
  rejectNameRefresh = true;
  await click('[aria-label="More actions for Refine Activity"]');
  await click(autoRename);
  await until(() => finishNameRefresh);
  finishNameRefresh(); finishNameRefresh = undefined;
  await until(() => evaluate(`Boolean(document.querySelector('dialog [role="alert"]'))`));
  assert.equal(workers[1].title, 'Refine Activity', 'failed generation preserves the name');
  await click('[aria-label="Close dialog"]');
  workers[1].title = 'Worktree 2'; await workbench.refresh();
  console.log('PASS: names type in once; context-menu rename, explicit refresh, failure, hover and reduced motion preserve the correct label.');
  await click('[aria-label="Toggle files · ⌘⌥B"]');
  await until(() => evaluate(`document.querySelector('.explorer-heading button.active')?.textContent.trim() === 'Files'`));
  assert.equal(await evaluate(`document.querySelector('.activity-panel').parentElement.hidden`), true);
  await until(() => evaluate(`Boolean(document.querySelector('.activity-panel h2'))`));
  assert.equal(await evaluate(`document.querySelector('.explorer-heading button.active').textContent.trim()`), 'Activity');
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2').textContent`), overview.title);
  assert.equal(await evaluate(`document.querySelector('.activity-topics details').open`), true);
  assert.equal(await evaluate(`document.querySelectorAll('.activity-complete-mark').length`), 1);
  assert.equal(await evaluate(`document.querySelector('.activity-item-complete').textContent.trim()`), 'Add a rename control.');
  assert.equal(await evaluate(`document.querySelector('.activity-complete-mark').getAttribute('aria-label')`), 'Reported complete');
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('.activity-topics li:not(.activity-item-complete)')).listStyleType`), 'none');
  await until(() => evaluate(`!document.querySelector('.activity-status')`));
  await writeFile(path.join(output, 'activity-completion.png'), Buffer.from((await call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
  assert.equal(await evaluate(`document.querySelectorAll('.activity-source').length`), 0);
  await until(() => evaluate(`document.querySelector('.activity-read-more')?.textContent === 'Read more'`));
  assert.ok(await evaluate(`(()=>{const p=document.querySelector('.activity-summary p');return p.clientHeight <= parseFloat(getComputedStyle(p).lineHeight)*2+1 && p.scrollHeight>p.clientHeight})()`));
  await click('.activity-read-more');
  assert.equal(await evaluate(`document.querySelector('.activity-read-more').getAttribute('aria-expanded')`), 'true');
  assert.equal(await evaluate(`document.querySelector('.activity-read-more').textContent`), 'Read less');
  assert.ok(await evaluate(`(()=>{const p=document.querySelector('.activity-summary p');return p.clientHeight>parseFloat(getComputedStyle(p).lineHeight)*2})()`));
  await click('.activity-read-more');
  assert.equal(await evaluate(`document.querySelector('.activity-read-more').getAttribute('aria-expanded')`), 'false');
  const reads = commands.filter(command => command.action === 'overview').length;
  await new Promise(resolve => setTimeout(resolve, 3200));
  assert.equal(commands.filter(command => command.action === 'overview').length, reads, 'settled summaries stop polling');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.explorer-heading')).paddingLeft`), '12px');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.explorer-heading')).paddingRight`), '12px');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.activity-reveal')).animationName`), 'none', 'reduced motion suppresses the reveal');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.activity-reveal')).animationName`), 'activity-reveal');
  console.log('PASS: Files waits for Activity, reveals it with reduced-motion support, expands the summary and stops polling when ready.');
  const activityWorkspace = workbench.snapshot.activeId;
  const otherActivityWorkspace = workbench.snapshot.workspaces.find(workspace => workspace.id !== activityWorkspace);
  const beforeActivitySwitch = commands.filter(command => command.action === 'overview').length;
  await workbench.call('activate', { workspaceId: otherActivityWorkspace.id });
  await until(() => commands.filter(command => command.action === 'overview').length > beforeActivitySwitch);
  await until(() => evaluate(`Boolean(document.querySelector('.activity-panel h2'))`));
  holdActivityRead = true;
  await workbench.call('activate', { workspaceId: activityWorkspace });
  await until(() => finishHeldActivityRead);
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2')?.textContent`), overview.title, 'returning shows cached Activity before its refresh completes');
  assert.equal(await evaluate(`document.querySelector('.explorer-heading button.active').textContent.trim()`), 'Activity');
  assert.equal(await evaluate(`!!document.querySelector('.activity-status')`), false, 'background reads do not replace saved content with Loading');
  const pendingActivityReads = commands.filter(command => command.action === 'overview').length;
  await click('[aria-label="Toggle files · ⌘⌥B"]');
  await click('[aria-label="Toggle files · ⌘⌥B"]');
  await until(() => evaluate(`Boolean(document.querySelector('.activity-panel h2'))`));
  assert.equal(commands.filter(command => command.action === 'overview').length, pendingActivityReads, 'remount shares the pending read');
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2').textContent`), overview.title);
  overview.title = 'Refreshed sidebar activity';
  holdActivityRead = false; finishHeldActivityRead(); finishHeldActivityRead = undefined;
  await until(() => evaluate(`document.querySelector('.activity-panel h2')?.textContent === 'Refreshed sidebar activity'`));
  console.log('PASS: Activity survives conversation switches and panel remounts while a shared background read is delayed.');
  activityRecovery = { id: 'repair', problem: 'source_validation', phase: 'waiting', attempts: 1,
    updatedAt: new Date().toISOString(), nextAttemptAt: new Date(Date.now() + 15000).toISOString(), retryAfter: new Date(Date.now() + 60000).toISOString() };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelector('.activity-notice')?.textContent.includes('summary will retry')`));
  assert.equal(await evaluate(`Boolean(document.querySelector('.activity-notice .inline-notice-actions button'))`), false);
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2').textContent`), overview.title);
  assert.doesNotMatch(await evaluate(`document.querySelector('.activity-notice').textContent`), /provider|Doctor/);
  assert.ok(await evaluate(`Math.abs(document.querySelector('.notification-stack').getBoundingClientRect().bottom - (innerHeight - 12)) < 1`), 'notices float at the bottom of the window');
  assert.ok(await evaluate(`Math.abs(document.querySelector('.notification-stack').getBoundingClientRect().width - (document.querySelector('.explorer-sidebar').getBoundingClientRect().width - 24)) < 1`), 'stack follows the sidebar width');
  const repairReads = commands.filter(command => command.action === 'overview').length;
  await new Promise(resolve => setTimeout(resolve, 3200));
  assert.ok(commands.filter(command => command.action === 'overview').length > repairReads);
  assert.ok(commands.filter(command => command.action === 'overview').every(command => !command.retry));
  activityRecovery = { ...activityRecovery, phase: 'paused', problem: 'unknown', retryAfter: new Date(Date.now() - 1000).toISOString() };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelector('.activity-notice')?.textContent.includes('Couldn’t update the summary. Showing the last saved version.')`));
  assert.ok(await evaluate(`Math.abs(document.querySelector('.activity-notice .inline-notice-actions button').getBoundingClientRect().left - document.querySelector('.activity-notice .inline-notice-text').getBoundingClientRect().left) < 1`), 'retry action aligns with the message text');
  const notify = (message, extra = {}) => { for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'hostError', message, ...extra })}\n\n`); };
  // A background error only becomes a toast once it keeps repeating; repeats still share one card.
  for (let i = 0; i < 3; i++) { notify('Couldn’t open the file. Try again.'); notify('Couldn’t connect to your computer.'); }
  await until(() => evaluate(`document.querySelectorAll('.notification-stack .error-toast').length === 2`));
  assert.equal(await evaluate(`document.querySelectorAll('.notification-stack > .inline-notice').length`), 3, 'summary and distinct errors share one stack');
  assert.ok(await evaluate(`(() => { const cards = [...document.querySelectorAll('.notification-stack > .inline-notice')].map(node => node.getBoundingClientRect()); return cards.every((card, index) => !index || card.top >= cards[index - 1].bottom + 7); })()`), 'cards never overlap each other');
  await writeFile(path.join(output, 'notification-stack.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('.error-toast .notice-dismiss');
  assert.equal(await evaluate(`document.querySelectorAll('.notification-stack > .inline-notice').length`), 2, 'closing a card preserves the other notices');
  await click('.error-toast .notice-dismiss');
  await click('[aria-label="Dismiss summary notice"]');
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await evaluate(`Boolean(document.querySelector('.activity-notice'))`), false, 'refetching the same recovery does not undo dismissal');
  activityRecovery = { ...activityRecovery, id: 'new-repair', updatedAt: new Date().toISOString() };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`Boolean(document.querySelector('.activity-notice'))`));
  await writeFile(path.join(output, 'activity-recovery.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  const savedTopics = overview.topics;
  overview.topics = Array.from({ length: 18 }, (_, index) => ({ ...savedTopics[0], id: `topic-${index}`, title: `Topic ${index}` }));
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelectorAll('.activity-topics details').length === 18`));
  const overlayBottom = await evaluate(`document.querySelector('.notification-stack').getBoundingClientRect().bottom`);
  await evaluate(`document.querySelector('.activity-content').scrollTop = document.querySelector('.activity-content').scrollHeight`);
  assert.equal(await evaluate(`document.querySelector('.notification-stack').getBoundingClientRect().bottom`), overlayBottom, 'overlay stays fixed while topics scroll');
  assert.ok(await evaluate(`document.querySelector('.activity-topics details:last-child').getBoundingClientRect().bottom <= document.querySelector('.notification-stack').getBoundingClientRect().top`), 'last topic can scroll clear of the overlay');
  overview.topics = savedTopics;
  const pausedRecovery = activityRecovery;
  activityRecovery = undefined;
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`!document.querySelector('.activity-notice')`));
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2').textContent`), overview.title, 'a successful summary update clears the error even with identical saved content');
  activityRecovery = pausedRecovery;
  activityRecovery = { ...activityRecovery, phase: 'needs_action', problem: 'provider_auth', retryAfter: new Date(Date.now() - 1000).toISOString() };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelector('.activity-notice')?.textContent.includes('Sign in')`));
  await click('.activity-notice .inline-notice-actions button');
  await until(() => commands.some(command => command.action === 'overview' && command.retry));
  await until(() => evaluate(`document.querySelector('.activity-notice .inline-notice-actions button')?.disabled === true`));
  finishActivityRetry();
  await until(() => evaluate(`document.querySelector('.activity-notice .inline-notice-actions button')?.disabled === false`));
  failActivityRead = true;
  await click('.activity-notice .inline-notice-actions button');
  // A failed read retries on its own and keeps the last summary, so it adds no notice of its own.
  await until(() => commands.filter(command => command.action === 'overview').length > 1);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.doesNotMatch(await evaluate(`document.querySelector('.notification-stack')?.textContent ?? ''`), /Retrying automatically|Couldn’t read Activity/);
  assert.doesNotMatch(await evaluate(`document.querySelector('.notification-stack').textContent`), /SECRET/);
  assert.equal(await evaluate(`document.querySelector('.activity-panel h2').textContent`), overview.title);
  await click('[aria-label="Toggle files · ⌘⌥B"]');
  await until(() => evaluate(`!document.querySelector('.activity-notice')`));
  holdActivityRead = true;
  await click('[aria-label="Toggle files · ⌘⌥B"]');
  await until(() => finishHeldActivityRead);
  assert.equal(await evaluate(`document.querySelector('.activity-notice button:not(.notice-dismiss)')?.disabled`), true, 'old Activity handlers cannot be used during remount');
  holdActivityRead = false; finishHeldActivityRead(); finishHeldActivityRead = undefined;
  await until(() => evaluate(`document.querySelector('.activity-notice button:not(.notice-dismiss)')?.disabled === false`));
  const retries = commands.filter(command => command.action === 'overview' && command.retry).length;
  failActivityRead = false; activityRecovery = undefined;
  // Recovery is a read, without a second click or another generation request.
  for (let n = 0; n < 400 && await evaluate(`Boolean(document.querySelector('.activity-notice'))`); n++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await evaluate(`Boolean(document.querySelector('.activity-notice'))`), false);
  assert.equal(commands.filter(command => command.action === 'overview' && command.retry).length, retries);
  console.log('PASS: Bottom notification stack preserves scrolling, clears resolved summary failures, polls safely and redacts transport failures.');
  pauseAdmission = true;
  for (const workspace of workbench.snapshot.workspaces) notify('Computer update in progress; new work is paused', { code: 'daemon_updating', workspaceId: workspace.id });
  await until(() => evaluate(`document.querySelectorAll('.error-toast').length === 1`));
  notify('An unsaved file could not be written. Keep this draft open and retry the save.', { settled: true });
  await until(() => evaluate(`document.querySelectorAll('.error-toast').length === 2`));
  const firstNotice = await evaluate(`document.querySelector('.error-toast').textContent`);
  notify('Computer update in progress; new work is paused');
  assert.equal(await evaluate(`document.querySelector('.error-toast').textContent`), firstNotice, 'repeat does not reorder cards');
  await call('Emulation.setDeviceMetricsOverride', { width: 1080, height: 620, deviceScaleFactor: 1, mobile: false });
  await writeFile(path.join(output, 'notification-update.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  assert.ok(await evaluate(`(() => { const stack = document.querySelector('.notification-stack'); return stack.scrollWidth <= stack.clientWidth && [...stack.querySelectorAll('button')].every(b => b.getBoundingClientRect().width >= 20); })()`), 'narrow stack keeps text and dismissal controls inside');
  pauseAdmission = false;
  for (let n = 0; n < 1000 && await evaluate(`document.querySelector('.notification-stack').textContent.includes('Computer update in progress')`); n++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await evaluate(`document.querySelectorAll('.error-toast').length`), 1, 'only the recovered condition clears');
  assert.match(await evaluate(`document.querySelector('.error-toast').textContent`), /unsaved file/);
  await writeFile(path.join(output, 'notification-recovered.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('.error-toast .notice-dismiss');
  console.log('PASS: computer-wide update warnings coalesce across worktrees, keep order and recover without hiding unrelated failures.');
  for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'command', command: 'settings' })}\n\n`);
  await until(() => evaluate(`Boolean(document.querySelector('.settings-page[open]'))`));
  await click('.settings-sidebar nav > div:last-child button');
  await until(() => evaluate(`Boolean(document.querySelector('.notification-health textarea'))`));
  assert.equal(await evaluate(`document.querySelector('.notification-health-details').open`), false, 'raw diagnostics are collapsed initially');
  assert.ok(await evaluate(`(() => { const back=document.querySelector('.settings-back').getBoundingClientRect(), main=document.querySelector('.settings-main').getBoundingClientRect(); return back.left >= main.left && back.left-main.left <= 20 && !document.querySelector('.settings-sidebar .settings-back'); })()`), 'Back belongs at the main pane left edge');
  const health = await evaluate(`JSON.parse(document.querySelector('.notification-health textarea').value)`);
  assert.ok(health.incidents.some(item => item.type === 'computer-update' && item.occurrences > 1 && item.recoveredAt !== undefined));
  assert.doesNotMatch(JSON.stringify(health), /SECRET|fixture-computer|fixture\/lucidity|unsaved file/);
  assert.ok(await evaluate(`document.querySelector('.settings-main').scrollWidth <= document.querySelector('.settings-main').clientWidth`));
  await writeFile(path.join(output, 'notification-health.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('.notification-health-details summary');
  assert.equal(await evaluate(`document.querySelector('.notification-health-details').open`), true);
  for (const [width, height, zoom] of [[1000, 700, 1.3], [620, 700, 1]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await evaluate(`document.body.style.zoom=${zoom}`);
    assert.ok(await evaluate(`(() => { const main=document.querySelector('.settings-scroll'); return main.scrollWidth <= main.clientWidth && document.querySelector('.notification-health').scrollWidth <= document.querySelector('.notification-health').clientWidth; })()`), 'health summary, actions and expanded report fit narrow and zoomed views');
  }
  await evaluate(`document.body.style.zoom=1`);
  await call('Emulation.setDeviceMetricsOverride', { width: 1080, height: 620, deviceScaleFactor: 1, mobile: false });
  await writeFile(path.join(output, 'notification-health-expanded.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));

  await evaluate(`window.healthPanel = document.querySelector('.notification-health textarea'); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(text) { window.copiedHealthReport = text; } } })`);
  // The diagnostics panel stays mounted when the new computer has registered its runtime.
  connection.view.presence.runtime = {
    protocol: 1, features: ['code'], permissions: ['coding'],
    defaults: { chat: 'claude', code: 'claude' },
    providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' },
      codex: { auth: 'authenticated', allowance: 'unknown' },
    },
  };
  connection.view.presence.computer.id = 'fixture-other-computer'; publishConnection();
  await until(() => evaluate(`JSON.parse(document.querySelector('.notification-health textarea').value).incidents.length === 0`));
  assert.equal(await evaluate(`window.healthPanel === document.querySelector('.notification-health textarea')`), true, 'computer switching resets the report while the panel stays mounted');
  await writeFile(path.join(output, 'notification-health-switched.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('.notification-health-actions button:nth-child(2)');
  await until(() => evaluate(`Boolean(window.copiedHealthReport)`));
  assert.equal(await evaluate(`JSON.parse(window.copiedHealthReport).incidents.length`), 0, 'copy cannot export the previous computer snapshot');
  notify('New computer action failed', { settled: true });
  await until(() => evaluate(`document.querySelector('.notification-stack').textContent.includes('New computer action failed')`));
  await click('.notification-health-actions button:first-child');
  assert.equal(await evaluate(`JSON.parse(document.querySelector('.notification-health textarea').value).incidents.length`), 1);
  await click('.notification-health-actions button:last-child');
  assert.equal(await evaluate(`JSON.parse(document.querySelector('.notification-health textarea').value).incidents.length`), 0);
  connection.view.presence.computer.id = 'fixture-computer'; publishConnection();
  await click('.settings-back');
  await until(() => evaluate(`!document.querySelector('.settings-page[open]')`));
  console.log('PASS: bounded notification health report excludes payloads, clears on request and resets displayed/copied incidents across a mounted computer switch.');

  connection.view.presence.readOnly = true; workbench.reconcile();
  await workbench.refresh();
  // A computer switch can briefly leave an inert copy of the old row in the sidebar.
  await until(() => evaluate(`!document.querySelector('.workspace-enter, .workspace-exit') &&
    document.querySelector('[aria-label="Archive Worktree 2"]')?.disabled`));
  await hover(moreActions);
  await until(() => evaluate(`(() => {
    const button = document.querySelector('${moreActions}');
    const { x, y, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })()`));
  await click(moreActions);
  await until(() => evaluate(`!!document.querySelector('${settingsMenuItem}')`));
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.worktree-context-menu button'), button => button.getAttribute('aria-disabled'))`), ['true', 'true', null]);
  await click(settingsMenuItem);
  await until(() => evaluate(`document.querySelector('dialog.worktree-settings .primary-button')?.disabled === true`));
  await click(cancelSettings);
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  await until(() => evaluate(`document.querySelector('.composer-footnote').textContent.includes('offline')`));
  assert.equal(await evaluate(`document.querySelector('[aria-label="Archive Worktree 2"]').disabled`), true);
  avatarUnavailable = true;
  await call('Network.setCacheDisabled', {cacheDisabled: true});
  await call('Page.reload');
  await until(() => evaluate(`Boolean(document.querySelector('.repository-group:first-child .repository-avatar svg'))`));
  assert.equal(await evaluate(`document.querySelector('.repository-avatar').getBoundingClientRect().width`), 18, 'failed avatar keeps its space');
  console.log('PASS: remote owner avatars and offline/local fallbacks, whole-row hover, stable narrow layout, keyboard actions, Main close policy, persistent close/reopen with drafts, archive pending/failure/success and offline/observer guards.');
  }
} finally {
  finishOrchestration?.(); finishArchive?.(); workbench.close(); socket?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await exited;
  }
  for (const response of clients) response.end();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
