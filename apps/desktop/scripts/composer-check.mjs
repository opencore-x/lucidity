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
let receive;
let rejectSend = false;
const sent = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer' } } },
  subscribe(listener) { receive = listener; return () => {}; },
};
let hold = false, release, historyReads = 0;
let queuedRuns = [], queuedImages = [], rejectWithdrawal = false, finishWithdrawal;
const queueActions = [], steers = [];
let rejectSteer = false;
connection.client = { watchTurn() {}, unwatchTurn() {}, send(request) {
  if (rejectSend) throw Error('Fixture rejected this message');
  sent.push(request);
  receive({ type: 'frame', frame: { requestId: request.id, seq: 1, type: 'accepted' } });
  receive({ type: 'frame', frame: { requestId: request.id, seq: 2, type: 'done', text: 'Image received.' } });
}, async request(request) {
  if (request.kind === 'steer') {
    steers.push(request);
    return { kind: 'control', accepted: !rejectSteer, message: rejectSteer ? 'Fixture steering rejected' : undefined };
  }
  if (request.kind === 'queue-control') {
    queueActions.push(request.action);
    const run = queuedRuns.find(run => run.requestId === request.targetId);
    if (request.action === 'draft') return { kind: 'control', accepted: true, queuedDraft: { text: run.prompt, images: queuedImages } };
    await new Promise(resolve => { finishWithdrawal = resolve; });
    if (rejectWithdrawal) return { kind: 'control', accepted: false, message: 'Fixture withdrawal rejected' };
    run.terminated = true;
    const frame = { requestId: run.requestId, seq: 2, type: 'cancelled', queueAction: 'cancel' };
    run.frames.push(frame); receive({ type: 'frame', frame });
    return { kind: 'control', accepted: true };
  }
  if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }] };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude', codeModel: 'Fixture model' } };
  if (request.kind === 'workspaces') {
    if (request.command.action === 'history') {
      historyReads++;
      if (hold) await new Promise(resolve => { release = resolve; });
      return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
        { requestId: '01900000-0000-7000-8000-000000000001', prompt: 'Earlier message', terminated: true,
          frames: [{ seq: 1, type: 'done', text: 'Saved conversation.' }] }, ...queuedRuns,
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
    const pendingRefresh = await measure();
    assert.deepEqual(pendingRefresh, before, 'refresh alone cannot move or disable the composer');
    await call('Input.insertText', { text: 'Still typing during refresh. ' });
    const during = await measure();
    assert.equal(during.disabled, false); assert.equal(during.visible, true); assert.equal(during.focused, true);
    assert.equal(during.draft, `${before.draft}Still typing during refresh. `);
    // Typing can legitimately add a wrapped line, especially with larger fonts at 130%.
    assert.equal(during.notice, '');
    hold = false; release(); await refreshing; await new Promise(r => setTimeout(r, 100));
    const after = await measure(); assert.deepEqual(after, during);
    connection.view.presence.readOnly = true; workbench.reconcile();
    await until(async () => (await measure()).notice.includes('Viewing'));
    const viewing = await measure(); assert.equal(viewing.disabled, true); assert.equal(viewing.top, after.top); assert.equal(viewing.sendTop, after.sendTop);
    connection.view.presence.readOnly = false; workbench.reconcile();
    await until(async () => !(await measure()).disabled);
    results.push({ width, height, zoom, before, pendingRefresh, during, after, viewing });
  }
  // Exercise a native file drop through Chrome, then the renderer/IPC/workbench path.
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.body.style.zoom = 1; document.querySelector('.composer textarea').focus()`);
  const draft = (await measure()).draft;
  const screenshot = path.join(output, 'drop-fixture.png');
  const fixturePng = await evaluate(`(() => { const canvas = document.createElement('canvas'); canvas.width = 10; canvas.height = 10; canvas.getContext('2d').fillRect(0, 0, 10, 10); return canvas.toDataURL().split(',')[1]; })()`);
  await writeFile(screenshot, Buffer.from(fixturePng, 'base64'));
  const drop = async files => {
    const { x, y } = await evaluate(`(() => { const r = document.querySelector('.composer textarea').getBoundingClientRect(); return {x: r.x + 30, y: r.y + 20}; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await call('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
  };
  await drop([screenshot]);
  await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 1`));
  assert.equal((await measure()).draft, draft);
  assert.equal((await measure()).focused, true);
  const imagePayload = await evaluate(`document.querySelector('.composer-image img').src.split(',')[1]`);
  rejectSend = true;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => evaluate(`document.body.textContent.includes('Fixture rejected this message')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 1);
  assert.equal((await measure()).draft, draft);
  rejectSend = false;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => evaluate(`!document.querySelector('.composer-image') && !document.querySelector('.composer textarea').value`));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].prompt, draft);
  assert.deepEqual(sent[0].images, [{ mediaType: 'image/png', dataBase64: imagePayload }]);
  await drop([screenshot]);
  await until(() => evaluate(`Boolean(document.querySelector('.composer-image'))`));
  await evaluate(`document.querySelector('[aria-label="Remove drop-fixture.png"]').click()`);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  assert.equal((await measure()).disabled, true);
  await drop([screenshot]);
  await until(() => evaluate(`Boolean(document.querySelector('.composer-image'))`));
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => sent.length === 2);
  assert.equal(sent[1].prompt, 'Please look at the attached images.');
  assert.deepEqual(sent[1].images, sent[0].images);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  await drop(Array(7).fill(screenshot));
  await until(() => evaluate(`document.body.textContent.includes('Attach up to 6 images')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  const invalid = path.join(output, 'unsupported.txt'); await writeFile(invalid, 'Not an image');
  await drop([invalid]);
  await until(() => evaluate(`document.body.textContent.includes('Drop PNG, JPEG')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  // A large screenshot is prepared within the shared inline payload bounds.
  await evaluate(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 3200; canvas.height = 1800;
    canvas.getContext('2d').fillRect(0, 0, 3200, 1800);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([blob], 'large.png', { type: 'image/png' }));
    document.querySelector('.composer textarea').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  })()`);
  await until(() => evaluate(`document.querySelector('.composer-image img')?.naturalWidth === 1568`));
  assert.ok(await evaluate(`document.querySelector('.composer-image img').src.length < 5000000`));
  await evaluate(`document.querySelector('[aria-label="Remove large.png"]').click()`);
  queuedImages = [{ mediaType: 'image/png', dataBase64: fixturePng }];
  queuedRuns = [
    { requestId: '01900000-0000-7000-8000-000000000011', prompt: 'Edit this follow-up with its image', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] },
  ];
  connection.view.presence.runtime = { features: ['queue-control', 'queue-draft', 'steer'] };
  workbench.reconcile(); await workbench.refresh();
  const edit = `document.querySelector('[aria-label="Edit queued message"]')`;
  await until(() => evaluate(`Boolean(${edit})`));
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`), false, 'waiting follow-ups do not expose Stop');
  assert.equal(await evaluate(`!!document.querySelector('.send-button .lucide-arrow-up')`), true);
  queuedRuns.unshift({ requestId: '01900000-0000-7000-8000-000000000010', prompt: 'Current work', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'running' }] });
  await workbench.refresh();
  await until(() => evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`));
  assert.equal(await evaluate(`!!document.querySelector('.send-button .lucide-arrow-up')`), true, 'running turns still use a send arrow');
  await evaluate(`document.querySelector('.composer textarea').focus()`);
  await call('Input.insertText', { text: 'Keep my existing draft' });
  assert.equal(await evaluate(`${edit}.disabled`), true);
  await evaluate(`document.querySelector('.composer textarea').select()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await until(() => evaluate(`!${edit}.disabled`));
  rejectWithdrawal = true;
  await evaluate(`${edit}.click()`);
  await until(() => finishWithdrawal);
  assert.equal(await evaluate(`document.querySelector('.composer textarea').readOnly`), true);
  assert.equal(await evaluate(`[...document.querySelectorAll('.queue button')].every(b => b.disabled)`), true);
  finishWithdrawal(); finishWithdrawal = undefined;
  await until(() => evaluate(`document.body.textContent.includes('Fixture withdrawal rejected')`));
  assert.equal((await measure()).draft, '');
  assert.equal(await evaluate(`document.querySelectorAll('.queue-message').length`), 1);
  rejectWithdrawal = false;
  await evaluate(`${edit}.click()`);
  await until(() => finishWithdrawal);
  finishWithdrawal(); finishWithdrawal = undefined;
  await until(() => evaluate(`document.querySelector('.composer textarea').value === 'Edit this follow-up with its image'`));
  assert.equal((await measure()).focused, true);
  assert.equal(await evaluate(`document.querySelector('.composer-image img').src.split(',')[1]`), fixturePng);
  assert.equal(await evaluate(`document.querySelectorAll('.queue-message').length`), 0);
  assert.deepEqual(queueActions, ['draft', 'cancel', 'draft', 'cancel']);
  assert.equal(sent.length, 2, 'editing cannot submit a turn');
  const enter = async (modifiers = 0) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers });
  };
  await enter(4);
  await until(() => evaluate(`document.body.textContent.includes('Images need a separate turn')`));
  assert.equal(steers.length, 0, 'steering never discards attachments');
  await evaluate(`document.querySelector('[aria-label="Remove Image 1"]').click(); document.querySelector('.composer textarea').focus()`);
  rejectSteer = true;
  await enter(4);
  await until(() => evaluate(`document.body.textContent.includes('Fixture steering rejected')`));
  assert.equal((await measure()).draft, 'Edit this follow-up with its image');
  rejectSteer = false;
  await enter(4);
  await until(async () => !(await measure()).draft);
  assert.equal(steers.length, 2);
  assert.equal(steers[1].targetId, queuedRuns[0].requestId);
  assert.equal(sent.length, 2, 'Cmd+Enter steers without queueing a new turn');
  assert.equal(await evaluate(`[...document.querySelectorAll('.message')].filter(m => m.textContent === 'Edit this follow-up with its image').length`), 1);
  await call('Input.insertText', { text: 'A normal follow-up' });
  await enter(); await until(() => sent.length === 3);
  assert.equal(sent[2].prompt, 'A normal follow-up'); assert.equal(sent[2].queue, true);
  assert.equal(steers.length, 2, 'plain Enter keeps queue semantics');
  console.log('PASS: Cmd+Enter steers, Enter queues, image steering is rejected intact and rejected steering retains the draft.');
  const active = queuedRuns[0]; active.terminated = true;
  const done = { requestId: active.requestId, seq: 2, type: 'done', text: 'Finished' };
  active.frames.push(done); receive({ type: 'frame', frame: done });
  await until(() => evaluate(`!document.querySelector('[aria-label="Stop agent"]')`));
  console.log('PASS: send arrow stays visible; Stop appears only for an active turn and disappears on completion.');
  console.log('PASS: queued edit protects an existing draft, locks actions during withdrawal, retains rejected queues and restores exact text/image bytes with focus.');
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ historyReads, results, imageTurns: sent.length }, null, 2));
  console.log('PASS: typed drafts, enabled Send during delayed refresh, focus retention, and stable composer geometry at both viewport sizes.');
  console.log('PASS: native screenshot drops, thumbnail removal, failed-send retention, text/image-only delivery, count/type limits, and resizing.');
  await call('Browser.close');
} finally {
  hold = false; release?.(); workbench.close(); socket?.close();
  if (child && child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); }
  for (const response of clients) response.end();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
