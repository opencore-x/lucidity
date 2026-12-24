/** Relaunch the built renderer on its saved view while the workspace list is slow or failing. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
import { RemoteWorkbench } from '../src/workbench.ts';
const { RoomRequestTimeoutError } = createRequire(import.meta.url)('@lucidity/shared/room-client');

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/startup-check', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));

const repoId = 'fixture/lucidity';
const worker = { workerId: '01900000-0000-7000-8000-000000000001', repoId, title: 'Saved worktree', brief: '',
  workspaceId: 'fixture-worker', conversationId: 'worker:fixture', state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
const overview = { title: 'Restored activity', summary: 'You reopened the saved worktree.', sourceVersion: 1, updatedAt: new Date().toISOString(), topics: [] };
/** `answer`, `hold` (no reply yet) or `fail` (the reply never comes back). */
let listMode = 'answer', release;
let listReads = 0, overviewReads = 0;
const terminalOpens = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Mac mini' },
    runtime: { protocol: 1, features: ['code', 'workspaces', 'workspace-io'], permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
      providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } } } },
subscribe: () => () => {} };
connection.client = { watchTurn() {}, unwatchTurn() {}, async request(request) {
  if (request.kind === 'repos') {
    listReads++;
    if (listMode === 'fail') throw new RoomRequestTimeoutError(request);
    if (listMode === 'hold') await new Promise(resolve => { release = resolve; });
    return { kind: 'repos', repos: [{ id: repoId, branch: 'dev', allowInPlace: true }] };
  }
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
  if (request.kind === 'models') return { kind: 'models', provider: request.provider, models: [{ id: 'sonnet', label: 'Sonnet', efforts: ['high'], isDefault: true }] };
  if (request.kind === 'workspace-io') {
    const { action } = request.command.operation;
    if (action === 'terminalOpen') terminalOpens.push(request.command.workerId);
    const result = action === 'files' ? { paths: ['README.md'], truncated: false }
      : action === 'changes' ? { branch: 'dev', head: 'abc', files: [] }
      : { output: '', running: true, generation: 'fixture', cursor: 0, reset: false, truncated: false };
    return { kind: 'workspace-io', result };
  }
  if (request.kind !== 'workspaces') throw Error(`Unexpected fixture request: ${request.kind}`);
  const { action } = request.command;
  if (action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
    { requestId: '01900000-0000-7000-8000-000000000005', prompt: 'Keep my place.', terminated: true, frames: [{ seq: 1, type: 'done', text: 'Your place is kept.' }] }] } };
  if (action === 'model-settings') return { kind: 'workspaces', snapshot: { workers: [], modelPreferences: null } };
  if (action === 'overview') { overviewReads++; return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status: 'ready', overview } } }; }
  return { kind: 'workspaces', snapshot: { workers: [structuredClone(worker)], openedCheckouts: [repoId] } };
} };

const clients = new Set();
/** Every request the renderer made, and every workspace request the workbench refused. */
let requests = [], refused = [];
let workbench;
const launchWorkbench = () => {
  workbench?.close();
  workbench = new RemoteWorkbench(connection, event => {
    for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
  }, () => true, { retryMs: 100 });
  workbench.reconcile();
};
const bridge = `localStorage.setItem('desktop-onboarding:fixture', 'done'); const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };
if (!localStorage.getItem('workbench')) localStorage.setItem('workbench', JSON.stringify({ left: true, right: true, terminal: true }));`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n');
      clients.add(response); request.on('close', () => clients.delete(response)); return;
    }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      requests.push({ method, workspaceId: input?.workspaceId });
      let result;
      try {
        result = method === 'listDevices' ? { devices: [], newDevices: [] } : method === 'connection' ? connection.view
          : method === 'windowState' ? { fullscreen: false } : await workbench.call(method, input);
      } catch (error) {
        // main.ts answers the rest itself; only workspace requests reach the workbench's check.
        if (input?.workspaceId) refused.push(`${method}: ${error.message}`);
        response.writeHead(500); response.end(JSON.stringify({ error: error.message })); return;
      }
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result ?? null)); return;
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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, label) => { for (let n = 0; n < 400; n++) { const value = await check(); if (value) return value; await sleep(25); } throw Error(`Timed out waiting for ${label}`); };
try {
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } }, 'Chrome');
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const text = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const selected = () => text('.sidebar [aria-current="page"]');
  const capture = async name => writeFile(path.join(output, name), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // A first session picks a worktree, which the renderer saves for next time.
  launchWorkbench();
  await call('Page.navigate', { url: origin });
  const row = `[...document.querySelectorAll('.sidebar button')].find(button => button.textContent.includes('Saved worktree'))`;
  await until(() => evaluate(`!!${row}`), 'the worktree row');
  await evaluate(`${row}.click()`);
  await until(async () => (await selected()).includes('Saved worktree'), 'the worktree selection');
  await until(() => evaluate(`localStorage.getItem('desktop-code-cache:["fixture","fixture-computer"]')?.includes('Your place is kept.') && !!JSON.parse(localStorage.getItem('workbench')).activeWorkspace`), 'the saved view');
  const savedId = await evaluate(`JSON.parse(localStorage.getItem('workbench')).activeWorkspace`);

  const relaunch = async mode => {
    await call('Page.navigate', { url: 'about:blank' });
    // The old page's last requests belong to the old workbench.
    await sleep(500);
    listMode = mode; release = undefined; listReads = 0; overviewReads = 0; terminalOpens.length = 0;
    launchWorkbench();
    requests = []; refused = [];
    await call('Page.navigate', { url: origin });
    await until(async () => (await selected()).includes('Saved worktree'), 'the saved worktree');
  };
  const assertWaiting = async name => {
    await capture(`${name}.png`);
    assert.deepEqual(refused, [], 'nothing is asked about a workspace the computer has not listed');
    assert.deepEqual(requests.filter(request => request.workspaceId).map(request => request.method), []);
    assert.ok((await selected()).includes('Saved worktree'), 'the saved selection stays on screen');
    assert.match(await text('.terminal-panel'), /when your computer lists this workspace/);
    assert.match(await text('.explorer-sidebar'), /Waiting for your computer to list this workspace/);
    assert.doesNotMatch(await text('.explorer-sidebar'), /Update Lucidity/);
  };
  const assertRecovered = async name => {
    await until(() => terminalOpens.includes(worker.workerId), 'the terminal to open');
    await sleep(500);
    assert.deepEqual(terminalOpens, [worker.workerId], 'restoring never opens a shell in another workspace');
    await until(() => overviewReads > 0, 'Activity to be read');
    await until(async () => (await text('.explorer-sidebar')).includes('Restored activity'), 'Activity to show');
    assert.ok((await selected()).includes('Saved worktree'));
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('workbench')).activeWorkspace`), savedId);
    assert.deepEqual(refused, []);
    await capture(`${name}.png`);
  };

  // A list that is slow to answer. Long enough for the old Activity retries to fire.
  await relaunch('hold');
  await sleep(2500);
  await assertWaiting('slow-waiting');
  listMode = 'answer'; release();
  await assertRecovered('slow-recovered');

  // A list that keeps failing, with no further connection events to prompt another read.
  await relaunch('fail');
  await until(() => listReads >= 6, 'the list to be tried again');
  await sleep(2000);
  await assertWaiting('failed-waiting');
  listMode = 'answer';
  await assertRecovered('failed-recovered');
  console.log('PASS: the saved worktree stays selected through a slow or failing list, sends no requests for it until it is listed, then recovers.');
} finally {
  workbench?.close();
  socket?.close(); child?.kill(); server.closeAllConnections(); server.close();
  await sleep(300);
  await rm(profile, { recursive: true, force: true });
}
