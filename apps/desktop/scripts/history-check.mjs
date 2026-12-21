/** Exercise production Desktop history and scroll behavior against a loopback fixture. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as workbenchModule from '../src/workbench.ts';

const { RemoteWorkbench } = workbenchModule.default ?? workbenchModule;
const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = path.resolve(process.argv[4] ?? fileURLToPath(new URL('../../../.context/history-check', import.meta.url)));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'lucidity-history-chrome-'));
const clients = new Set();
const workerId = '01900000-0000-7000-8000-000000000065';
const worker = { workerId, repoId: 'fixture/repo', title: 'Short worktree', state: 'ready', branch: 'fixture/short', path: '/fixture/short' };
const id = index => `01900000-${index.toString(16).padStart(4, '0')}-7000-8000-000000000001`;
let receive, holdOlder, releaseOlder, failOlder = false, headEnd = 1000;
const heads = [], older = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Fixture computer' } } },
  subscribe(listener) { receive = listener; return () => {}; },
  client: { watchTurn() {}, unwatchTurn() {}, async request(request) {
    if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }] };
    if (request.kind === 'getConfig') return { kind: 'config', config: { codeProvider: 'claude', codeModel: 'sonnet', codeEffort: 'medium', allowInPlace: true, repos: [{ id: 'fixture/repo', path: '/fixture/repo' }] } };
    if (request.kind !== 'workspaces') throw new Error(`Unexpected fixture request: ${request.kind}`);
    const command = request.command;
    if (command.action !== 'history') return { kind: 'workspaces', snapshot: { workers: [worker], openedCheckouts: ['fixture/repo'] } };
    if (command.before) {
      older.push(command.before);
      if (failOlder) { failOlder = false; throw new Error('Fixture archive unavailable'); }
      if (holdOlder) await new Promise(resolve => { releaseOlder = resolve; });
    } else heads.push(command.workerId ?? 'main');
    const end = command.before ? parseInt(command.before.split('-')[1], 16) : command.workerId ? 2 : headEnd;
    const start = Math.max(command.workerId && !command.before ? 1 : 0, end - 10);
    const runs = Array.from({ length: end - start }, (_, i) => {
      const index = start + i;
      const active = !command.workerId && index === 999;
      return { requestId: id(index), prompt: `Review synthetic turn ${index}`, terminated: !active,
        frames: active ? [{ seq: 1, type: 'queue_state', state: 'running' }, { seq: 2, type: 'delta', text: 'Checking the fixture.' }]
          : [{ seq: 1, type: 'done', text: `Turn ${index} checked. The sample still reads clearly.` }] };
    });
    return { kind: 'workspaces', snapshot: { workers: [worker], runs, nextBefore: start ? id(start) : undefined,
      ...(command.workerId ? {} : { checkout: { repoId: 'fixture/repo', conversationId: 'main', revision: '0' } }) } };
  } },
};
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});
const bridge = `localStorage.setItem('desktop-onboarding:fixture', 'done');
localStorage.setItem('workbench', JSON.stringify({left: false, right: false}));
const listeners = new Set();
new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
    const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };`;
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
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result ?? null)); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, request.url === '/' ? 'index.html' : '.' + request.url);
    if (!file.startsWith(dist + path.sep)) { response.writeHead(404).end(); return; }
    const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
    response.setHeader('Content-Type', mime[path.extname(file)] ?? 'application/octet-stream');
    const data = await readFile(file);
    response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: String(error) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let child, socket, captureFailure, sequence = 0;
const pending = new Map();
const until = async check => {
  for (let attempt = 0; attempt < 230; attempt++) {
    const result = await check(); if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('History fixture timed out.');
};
try {
  workbench.reconcile();
  await workbench.refresh();
  child = spawn(chrome, ['--headless=new', '--disable-background-networking', '--disable-smooth-scrolling', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch {} });
  const [page] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const event = JSON.parse(data), request = pending.get(event.id);
    if (request) { pending.delete(event.id); event.error ? request.reject(event.error) : request.resolve(event.result); }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const capture = async name => {
    const { data } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, name + '.png'), Buffer.from(data, 'base64'));
  };
  captureFailure = async () => {
    await capture('desktop-history-failure');
    console.error({ heads, older });
    console.error(await evaluate(`JSON.stringify({ rows: document.querySelectorAll('[data-message-id]').length,
      control: document.querySelector('.history-page-control')?.textContent, scrollTop: document.querySelector('.messages')?.scrollTop })`));
  };
  const rows = "document.querySelectorAll('[data-message-id]')";
  const scroll = "document.querySelector('.messages')";
  const top = async () => { await evaluate(`${scroll}.scrollTop = 8`); };
  const wheel = async () => {
    const [x, y] = await evaluate(`(() => { const r = ${scroll}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + 32]; })()`);
    await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -16 });
  };
  const rect = row => evaluate(`document.querySelector('[data-message-id="${row}"]').getBoundingClientRect().top`);
  const anchor = id(990) + ':user';
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(() => evaluate(`${rows}.length === 20 && !!document.querySelector('.composer-editor')`));
  assert.equal(heads.filter(scope => scope === 'main').length, 1);
  assert.deepEqual(older, []);
  assert.equal(await evaluate("!!document.querySelector('.history-page-control')"), false);

  holdOlder = true;
  await top();
  for (let burst = 0; burst < 5; burst++) await wheel();
  await until(() => !!releaseOlder);
  assert.deepEqual(older, [id(990)]);
  await new Promise(resolve => setTimeout(resolve, 120));
  const before = await rect(anchor);
  receive({ type: 'frame', frame: { requestId: id(999), seq: 3, type: 'delta', text: ' More live output while the archive is held.' } });
  holdOlder = false; releaseOlder();
  await until(() => evaluate(`${rows}.length === 40`));
  await until(async () => Math.abs(await rect(anchor) - before) <= 1);
  const afterPrepend = await rect(anchor);
  await until(() => evaluate("document.querySelector('.messages')?.textContent.includes('More live output while the archive is held.')"));
  await evaluate(`(() => {
    const img = document.createElement('img'); img.width = 160;
    img.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="teal"/></svg>';
    ${rows}[0].append(img);
  })()`);
  await until(() => evaluate(`${rows}[0].querySelector('img')?.naturalHeight === 100`));
  await until(async () => Math.abs(await rect(anchor) - before) <= 1);
  const afterImage = await rect(anchor);
  assert.equal(older.length, 1, 'prepend or late layout changes never fetch another page');

  failOlder = true;
  await new Promise(resolve => setTimeout(resolve, 220));
  await top(); await wheel();
  await until(() => evaluate("document.querySelector('.history-page-control button')?.textContent === 'Retry earlier messages'"));
  await evaluate("document.querySelector('.history-page-control').scrollIntoView({ block: 'start' })");
  await capture('desktop-history-retry');
  await evaluate("document.querySelector('.history-page-control button').click()");
  await until(() => evaluate(`${rows}.length === 60`));
  assert.deepEqual(older, [id(990), id(980), id(980)]);

  // The held archive never resolves until the new head is on screen.
  await new Promise(resolve => setTimeout(resolve, 220));
  holdOlder = true; releaseOlder = undefined;
  await top(); await wheel();
  await until(() => !!releaseOlder);
  assert.equal(older.at(-1), id(970));

  headEnd = 1025;
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  connection.view.presence.daemonConnected = true; workbench.reconcile();
  await until(() => evaluate("document.querySelector('.history-page-control button')?.textContent === 'Load missing messages'"));
  assert.equal(older.length, 4, 'a reconnect leaves its gap for demand');
  holdOlder = false; releaseOlder();
  await evaluate('new Promise(resolve => setTimeout(resolve, 150))');
  assert.equal(await evaluate(`!!document.querySelector('[data-message-id="${id(960)}:user"]')`), false);
  await evaluate("document.querySelector('.history-page-control').scrollIntoView({ block: 'center' })");
  await until(() => evaluate(`(() => {
    const control = document.querySelector('.history-page-control').getBoundingClientRect(), viewport = ${scroll}.getBoundingClientRect();
    return control.top >= viewport.top && control.bottom <= viewport.bottom;
  })()`));
  assert.equal(await evaluate("document.querySelector('.history-page-control').nextElementSibling.dataset.messageId"), id(1015) + ':user');
  await capture('desktop-history-gap');

  const short = workbench.snapshot.workspaces.find(item => item.workerId === workerId);
  await workbench.call('activate', { workspaceId: short.id });
  await until(() => evaluate("document.querySelector('.history-page-control button')?.textContent === 'Load earlier messages'"));
  const fallback = "document.querySelector('.history-page-control button')";
  await until(() => evaluate(`${fallback} && !${fallback}.disabled`));
  await evaluate(`${fallback}.focus()`);
  assert.equal(await evaluate(`document.activeElement === ${fallback}`), true);
  await capture('desktop-history-short');
  const space = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
  await call('Input.dispatchKeyEvent', { type: 'keyDown', ...space, text: ' ' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', ...space });
  await until(() => evaluate(`${rows}.length === 4`));
  assert.equal(older.at(-1), id(1));
  console.log(JSON.stringify({ oldestAfterFirstPage: 980, mainAtRest: 1, burstReads: 1,
    anchorPx: { before, afterPrepend, afterImage }, failedCursor: id(980), totalOlderRequests: older.length }));
} catch (error) {
  if (captureFailure) await captureFailure().catch(() => {});
  throw error;
} finally {
  socket?.close(); child?.kill();
  for (const response of clients) response.end();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  workbench.close();
  if (child && child.exitCode === null && child.signalCode === null) await new Promise(resolve => child.once('exit', resolve));
  await rm(profile, { recursive: true, force: true });
}
