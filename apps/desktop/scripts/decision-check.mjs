/** Exercise decision cards in the built renderer with the real workbench and isolated tasks. Run `pnpm build` first. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RemoteWorkbench } from '../src/workbench.ts';

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/decision-cards', import.meta.url));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));

const id = number => `01900000-0000-7000-8000-${String(number).padStart(12, '0')}`;
const closeChoices = [{ id: 'keep', label: 'Keep', effect: 'none' }, { id: 'close', label: 'Close task', effect: 'complete_task' }];
const set = { id: id(900), title: 'Task cleanup', groups: [
  { id: 'built', title: 'Already built', summary: 'Checked against the code', choices: closeChoices, items: [
    { id: 'push', taskId: id(1), title: '#272 Push alerts from the computer to the phone', suggested: 'close',
      reason: 'Push reaches the phone for coding and disk warnings.', warning: 'Built in part. The “briefing ready” alert it also asks for is not wired.', comment: 'Closed after checking the push path.' },
    { id: 'fade', taskId: id(2), title: '#376 Scroll-edge fade', reason: 'The old blur component is gone.', suggested: 'close' },
    { id: 'updates', taskId: id(3), title: '#416 Updates without a new build', reason: 'Over-the-air updates work.' },
    { id: 'weekly', taskId: id(4), title: '#501 Weekly release check', reason: 'This week’s check passed.' },
  ] },
  { id: 'questions', title: 'Questions', choices: [{ id: 'later', label: 'Later', effect: 'none' }, { id: 'now', label: 'Do it now', effect: 'none' }], items: [
    { id: 'web', title: 'Should the web redirect wait?', detail: 'Old task numbers open in the apps but not on the web.' },
  ] },
] };
const tasks = new Map([1, 2, 3, 4].map(number => [id(number), { id: id(number), status: 'pending', recurringFrequency: number === 4 ? 'weekly' : null,
  title: set.groups[0].items[number - 1].title,
  description: Array.from({ length: 12 }, (_, line) => `Paragraph ${line + 1}. The phone is suspended in the background, so alerts need a push with a device token registry.`).join('\n\n') }]));
const taskCalls = [], sent = [];
let failUpdates = true, rejectSend = false;

const clients = new Set();
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Mac mini' } } },
  subscribe() { return () => {}; } };
connection.client = { watchTurn() {}, unwatchTurn() {}, async request(request) {
  if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: 'fixture/lucidity', branch: 'dev', allowInPlace: true }] };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
  if (request.kind === 'workspaces') {
    if (request.command.action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
      { requestId: id(100), prompt: 'Which of my tasks are already done?', terminated: true, frames: [
        { seq: 1, type: 'delta', text: 'I checked the open tasks against the code. Start with the closures.' },
        { seq: 2, type: 'decisions', requestId: id(100), set },
        { seq: 3, type: 'done', text: 'I checked the open tasks against the code. Start with the closures.' },
      ] },
    ] } };
    return { kind: 'workspaces', snapshot: { workers: [], openedCheckouts: ['fixture/lucidity'] } };
  }
  throw Error(`Unexpected fixture request: ${request.kind}`);
} };
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});

async function answer(method, input) {
  if (method === 'connection') return connection.view;
  if (method === 'listDevices') return { devices: [], newDevices: [] };
  if (method === 'send') {
    if (rejectSend) throw Error('Fixture rejected this message');
    sent.push(input.text); return workbench.call('snapshot');
  }
  if (method === 'taskComments') return [{ id: id(200), content: 'Parked until the paid developer program is active.', authorKind: 'human', authorName: 'Fixture', createdAt: '2026-12-01T10:00:00.000Z' }];
  if (method === 'taskGet') return tasks.get(input.id);
  if (method === 'taskComplete') {
    taskCalls.push([method, input.id, input.state]);
    if (input.id === id(3) && failUpdates) { failUpdates = false; throw Error('Tasks request failed (503).'); }
    tasks.get(input.id).status = input.state; return tasks.get(input.id);
  }
  if (method === 'taskCommentCreate') { taskCalls.push([method, input.id]); return {}; }
  return workbench.call(method, input);
}

const bridge = `localStorage.setItem('desktop-onboarding:fixture', 'done'); const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result.value; } };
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
      const value = await answer(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ value })); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, `.${request.url === '/' ? '/index.html' : request.url}`);
    if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid fixture path');
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }[path.extname(file)];
    response.setHeader('Content-Type', type ?? 'application/octet-stream');
    const data = await readFile(file);
    response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: error.message })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let child, socket;
const pending = new Map(); let next = 0;
const until = async (check, label = 'fixture') => { for (let n = 0; n < 200; n++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 25)); } throw Error(`Timed out: ${label}`); };
try {
  workbench.reconcile(); await workbench.refresh();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const exceptions = [];
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (result.method === 'Runtime.exceptionThrown') exceptions.push(result.params.exceptionDetails.exception?.description);
    if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const wait = selector => until(() => exists(selector), selector);
  const textOf = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const box = selector => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }; })()`);
  const click = async selector => {
    await wait(selector);
    // The transcript follows its newest text after layout, so click only once the target is on top and still.
    let previous;
    const point = await until(async () => {
      const current = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const target = document.querySelector(${JSON.stringify(selector)}), r = target.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        resolve(target.contains(document.elementFromPoint(x, y)) ? { x, y } : null);
      })))`);
      const still = current && previous?.x === current.x && previous.y === current.y;
      previous = current;
      await new Promise(resolve => setTimeout(resolve, 150));
      return still && current;
    }, `${selector} to be clickable`);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  };
  const clickText = async (scope, label) => {
    await until(() => evaluate(`(() => { document.querySelector('[data-check]')?.removeAttribute('data-check');
      const found = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find(node => (node.getAttribute('aria-label') || node.textContent) === ${JSON.stringify(label)} && !node.disabled);
      found?.setAttribute('data-check', ''); found?.scrollIntoView({ block: 'nearest' }); return !!found; })()`), `button ${label}`);
    await click('[data-check]');
  };
  const keys = { Escape: 27, Enter: 13, Tab: 9 };
  const press = async key => {
    const printable = key.length === 1;
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: keys[key] ?? key.toUpperCase().charCodeAt(0), ...(printable ? { text: key } : key === 'Enter' ? { text: '\r' } : {}) });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: keys[key] ?? key.toUpperCase().charCodeAt(0) });
  };
  const shot = async name => {
    await new Promise(resolve => setTimeout(resolve, 450));
    await writeFile(path.join(output, `${name}.png`), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const where = () => textOf('.decision-where');
  const composerHeight = async () => (await box('.composer')).height;

  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin });
  await wait('.decision-summary');
  await shot('01-summary');
  const restingHeight = await composerHeight();

  await clickText('.decision-summary', 'Review: Task cleanup');
  await wait('.decision-dock.is-card');
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.decision-dock')`), true, 'opening moves focus to the card');
  assert.equal(await where(), 'Already built · 1 of 4');
  assert.equal(await textOf('.composer-placeholder'), 'Ask about #272…');
  assert.equal(await composerHeight(), restingHeight, 'the composer keeps its height');
  assert.ok((await box('.decision-dock')).bottom <= (await box('.composer-input')).y, 'the card sits above the composer');
  const sameWidth = async () => {
    const summary = await box('.decision-summary'), card = await box('.decision-dock');
    assert.ok(Math.abs(summary.x - card.x) < 1 && Math.abs(summary.width - card.width) < 1,
      `the summary lines up with the card (summary ${summary.x} + ${summary.width}, card ${card.x} + ${card.width})`);
  };
  await sameWidth();
  await shot('02-card');

  await press('Escape');
  await wait('.decision-bar');
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Back to card');
  await shot('03-hidden-bar');
  await press('Enter');
  await wait('.decision-dock.is-card');

  await click('.composer-editor');
  await call('Input.insertText', { text: 'What is missing' });
  for (const key of ['1', 's', 'u', 'l']) await press(key);
  await press('Escape');
  assert.equal(await where(), 'Already built · 1 of 4', 'composer typing does not reach the card');
  assert.equal(await exists('.decision-dock.is-card'), true);
  assert.equal(await composerHeight(), restingHeight);
  rejectSend = true;
  await press('Enter');
  await until(() => evaluate(`document.querySelector('.composer-editor').textContent.startsWith('What is missing')`), 'draft restored');
  await wait('.decision-dock.is-card');
  assert.equal(await evaluate(`document.querySelector('.composer-editor').textContent`), 'What is missing1sul', 'a rejected send restores the draft without the card line');
  rejectSend = false;
  await until(() => evaluate(`!document.querySelector('.send-button').disabled`), 'send enabled');
  await click('.send-button');
  await until(() => sent.length === 1, 'message sent');
  assert.equal(sent[0], 'About “#272 Push alerts from the computer to the phone”:\nWhat is missing1sul');
  await wait('.decision-bar');
  assert.equal(await textOf('.composer-placeholder'), 'Ask, build, or explore…');

  await clickText('.decision-bar', 'Back to card');
  await clickText('.decision-dock', 'Read more');
  await until(async () => (await textOf('.decision-detail')).includes('Parked until'), 'task details');
  const reading = await box('.decision-detail'), floating = await box('.decision-choices.is-floating');
  assert.ok(floating.y > reading.y && floating.bottom <= reading.bottom + 1, 'choices float over the text');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.decision-choices.is-floating')).backgroundColor`), 'rgba(0, 0, 0, 0)');
  await shot('04-read-more');
  await press('Escape');
  await clickText('.decision-dock', 'Show list');
  assert.equal(await evaluate(`document.querySelectorAll('.decision-rows [aria-pressed="true"]').length`), 0);
  await shot('05-list');
  await press('Escape');

  for (let index = 1; index <= 4; index++) {
    await until(async () => await where() === `Already built · ${index} of 4`, `card ${index}`);
    await press('2');
  }
  await until(async () => await where() === 'Questions · 1 of 1', 'next group');
  await press('s');
  await wait('.decision-dock.is-review');
  assert.deepEqual(taskCalls, [], 'nothing changes before Apply');
  await shot('06-review');

  await clickText('.decision-dock', 'Apply 4 changes');
  await until(async () => (await textOf('.decision-dock')).includes('Not applied: Tasks request failed (503).'), 'failure shown');
  await until(async () => (await textOf('.decision-dock')).includes('This task repeats'), 'repeating task reported');
  assert.deepEqual(taskCalls.map(call => call.join(' ')), [`taskCommentCreate ${id(1)}`, `taskComplete ${id(1)} completed`,
    `taskComplete ${id(2)} completed`, `taskComplete ${id(3)} completed`]);
  await shot('07-applied-with-failures');
  await clickText('.decision-dock', 'Apply 2 changes');
  await until(() => tasks.get(id(3)).status === 'completed', 'retry');
  assert.equal(taskCalls.filter(call => call[1] === id(1)).length, 2, 'the first task is not completed again');
  await clickText('.decision-dock', 'Undo 1 change');
  await until(() => tasks.get(id(3)).status === 'pending', 'undo');
  assert.equal(tasks.get(id(1)).status, 'completed');

  await clickText('.decision-dock', 'Add report to message');
  await until(async () => (await textOf('.composer-editor')).includes('Decisions for “Task cleanup”'), 'report in composer');
  assert.equal(sent.length, 1, 'the report is never sent automatically');

  await call('Page.reload');
  await wait('.decision-summary');
  await until(async () => (await textOf('.decision-summary')).includes('4 of 4 marked · 2 applied'), 'marks survive restart');

  await call('Emulation.setDeviceMetricsOverride', { width: 820, height: 560, deviceScaleFactor: 1, mobile: false });
  await clickText('.decision-summary', 'Resume: Task cleanup');
  await wait('.decision-dock.is-review');
  await clickText('.decision-review-group[aria-label="Already built"]', '#272 Push alerts from the computer to the phoneTask completed');
  await wait('.decision-dock.is-card');
  const dock = await box('.decision-dock'), input = await box('.composer-input'), chat = await box('.chat-panel');
  assert.ok(dock.y >= chat.y && dock.bottom <= input.y && input.bottom <= chat.bottom, 'a small window keeps card and composer inside the conversation');
  assert.equal(await evaluate(`(() => { const card = document.querySelector('.decision-dock').getBoundingClientRect();
    return [...document.querySelectorAll('.decision-choices button')].every(button => { const r = button.getBoundingClientRect(); return r.bottom <= card.bottom && r.top >= card.top; }); })()`), true, 'choices stay visible');
  await sameWidth();
  await shot('08-small-window');

  assert.deepEqual(exceptions, []);
  console.log(`PASS: decision cards in the built renderer. Screenshots in ${output}`);
} finally {
  socket?.close(); child?.kill();
  for (const response of clients) response.end();
  server.close(); workbench.close();
  await new Promise(resolve => setTimeout(resolve, 300));
  await rm(profile, { recursive: true, force: true });
}
