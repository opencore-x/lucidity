/** Exercise the built renderer with the real workbench and an isolated delayed daemon. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RemoteWorkbench } from '../src/workbench.ts';

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/composer-check', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));
const clients = new Set();
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer' } } },
  subscribe() { return () => {}; },
};
let hold = false, release, historyReads = 0;
connection.client = { watchTurn() {}, unwatchTurn() {}, async request(request) {
  if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }] };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude', codeModel: 'Fixture model' } };
  if (request.kind === 'workspaces') {
    if (request.command.action === 'history') {
      historyReads++;
      if (hold) await new Promise(resolve => { release = resolve; });
      return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
        { requestId: '01900000-0000-7000-8000-000000000001', prompt: 'Earlier message', terminated: true,
          frames: [{ seq: 1, type: 'done', text: 'Saved conversation.' }] },
      ] } };
    }
    return { kind: 'workspaces', snapshot: { workers: [], openedCheckouts: ['fixture/repo'] } };
  }
  throw Error(`Unexpected fixture request: ${request.kind}`);
} };
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});
const bridge = `const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };
localStorage.setItem('workbench', JSON.stringify({ left: false, right: false }));`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n');
      clients.add(response); request.on('close', () => clients.delete(response)); return;
    }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      const result = method === 'connection' ? connection.view : await workbench.call(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result)); return;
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
  workbench.reconcile(); await workbench.refresh();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => { console.error(error); });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  await call('Page.navigate', { url: origin });
  await until(() => evaluate(`Boolean(document.querySelector('.composer textarea'))`));
  const measure = () => evaluate(`(() => { const input = document.querySelector('.composer textarea'), send = document.querySelector('.send-button'), composer = document.querySelector('.composer-input');
    return { top: composer.getBoundingClientRect().top, height: composer.getBoundingClientRect().height, sendTop: send.getBoundingClientRect().top,
      disabled: send.disabled, visible: send.getBoundingClientRect().width > 0, draft: input.value, focused: document.activeElement === input,
      notice: document.querySelector('.composer-footnote').textContent }; })()`);
  const results = [];
  for (const [width, height, zoom] of [[1280, 800, 1], [1000, 680, 1.3]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await evaluate(`document.body.style.zoom = ${zoom}; document.querySelector('.composer textarea').focus()`);
    await call('Input.insertText', { text: 'Typing a draft. ' });
    await new Promise(r => setTimeout(r, 100));
    const before = await measure(); assert.equal(before.disabled, false); assert.equal(before.focused, true);
    hold = true; release = undefined; const refreshing = workbench.refresh();
    await until(() => release); await new Promise(r => setTimeout(r, 100));
    await call('Input.insertText', { text: 'Still typing during refresh. ' });
    const during = await measure();
    assert.equal(during.disabled, false); assert.equal(during.visible, true); assert.equal(during.focused, true);
    assert.equal(during.draft, `${before.draft}Still typing during refresh. `);
    assert.equal(during.notice, ''); assert.equal(during.top, before.top); assert.equal(during.sendTop, before.sendTop);
    hold = false; release(); await refreshing; await new Promise(r => setTimeout(r, 100));
    const after = await measure(); assert.deepEqual(after, during);
    connection.view.presence.readOnly = true; workbench.reconcile();
    await until(async () => (await measure()).notice.includes('Viewing'));
    const viewing = await measure(); assert.equal(viewing.disabled, true); assert.equal(viewing.top, after.top); assert.equal(viewing.sendTop, after.sendTop);
    connection.view.presence.readOnly = false; workbench.reconcile();
    await until(async () => !(await measure()).disabled);
    results.push({ width, height, zoom, before, during, after, viewing });
  }
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ historyReads, results }, null, 2));
  console.log('PASS: typed drafts, enabled Send during delayed refresh, focus retention, and stable composer geometry at both viewport sizes.');
  await call('Browser.close');
} finally {
  hold = false; release?.(); workbench.close(); socket?.close();
  if (child && child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); }
  for (const response of clients) response.end();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
