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
const closeChoices = [{ id: 'keep', label: 'Keep open', effect: 'none' }, { id: 'close', label: 'Close task', effect: 'complete_task' }];
// The longest labels and text an agent can send, to check nothing is cut off.
const longTitle = 'Which release should carry the decision cards, the offline message queue and the disk space warnings, given that the phone build has not been seen on a device and the desktop one only in a browser?';
const longText = 'The desktop build is checked against fixtures in a browser. The phone build has not been seen on a device, so shipping both together means the phone goes out unproven. Waiting costs a week but lets both be tried by hand before anyone depends on them. Nothing here changes a task until you send.';
const set = { id: id(900), title: 'Task cleanup', groups: [
  { id: 'built', title: 'Already built', choices: closeChoices, items: [
    { id: 'push', taskId: id(1), title: '#272 Push alerts from the computer to the phone', suggested: 'keep',
      reason: 'Coding alerts already reach your phone.', warning: 'The “briefing ready” alert this task also asks for is still missing.' },
    { id: 'fade', taskId: id(2), title: '#376 Scroll-edge fade', reason: 'The old blur component is gone.', suggested: 'close', comment: 'Closed after checking the fade.' },
    { id: 'updates', taskId: id(3), title: '#416 Updates without a new build', reason: 'Over-the-air updates work.' },
    { id: 'weekly', taskId: id(4), title: '#501 Weekly release check', reason: 'This week’s check passed.' },
  ] },
  { id: 'questions', title: 'Questions', choices: [{ id: 'no', label: 'No', effect: 'none' }, { id: 'yes', label: 'Yes', effect: 'none' }], items: [
    { id: 'access', title: 'Should leaving an organization also remove project access?', suggested: 'yes',
      reason: 'Today, someone who was added to one project can still open it after they leave.' },
  ] },
  { id: 'release', title: 'Release', choices: [
    { id: 'now', label: 'Ship both with this week’s one', effect: 'none' }, { id: 'later', label: 'Hold both until next release.', effect: 'none' },
    { id: 'split', label: 'Ship desktop now, phone later.', effect: 'none' }], items: [
    { id: 'train', title: longTitle, reason: longText, warning: longText, suggested: 'split' },
  ] },
] };
const task = number => ({ id: id(number), taskNumber: 200 + number, status: 'pending', recurringFrequency: number === 4 ? 'weekly' : null,
  currentOccurrenceId: null, projectId: null, milestoneId: null, parentTaskId: null, dueDate: null, priority: 500, userId: 'fixture',
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', title: set.groups[0].items[number - 1].title,
  description: Array.from({ length: 12 }, (_, line) => `Paragraph ${line + 1}. The phone is suspended in the background, so alerts need a push with a device token registry.`).join('\n\n') });
const tasks = new Map([1, 2, 3, 4].map(number => [id(number), task(number)]));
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
    sent.push(input.text); await new Promise(resolve => setTimeout(resolve, 300)); return workbench.call('snapshot');
  }
  if (method === 'taskProjects' || method === 'taskMilestones') return [];
  if (method === 'taskList') return { tasks: [], total: 0, hasMore: false };
  if (method === 'taskActivity') return { events: [], nextCursor: null };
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
  const keys = { Escape: 27, Enter: 13, Tab: 9, Backspace: 8 };
  const press = async key => {
    const printable = key.length === 1;
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: keys[key] ?? key.toUpperCase().charCodeAt(0), ...(printable ? { text: key } : key === 'Enter' ? { text: '\r' } : {}) });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: keys[key] ?? key.toUpperCase().charCodeAt(0) });
  };
  const shot = async name => {
    await new Promise(resolve => setTimeout(resolve, 450));
    await writeFile(path.join(output, `${name}.png`), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const where = () => textOf('.decision-position');
  const at = position => until(async () => await where() === position, `question ${position}`);
  const composerText = () => evaluate(`document.querySelector('.composer-editor').textContent`);
  const composerHeight = async () => (await box('.composer')).height;
  const clearComposer = async () => {
    await click('.composer-editor');
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2, commands: ['selectAll'] });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
    await press('Backspace');
    await until(async () => await composerText() === '', 'empty composer');
  };
  const type = async text => { await click('.composer-editor'); await call('Input.insertText', { text }); };
  const gone = () => evaluate(`!document.querySelector('.decision-dock, .decision-quote, .decision-return')`);
  const sameAsComposer = async selector => {
    const card = await box(selector), input = await box('.composer-input');
    assert.ok(Math.abs(card.x - input.x) < 1.5 && Math.abs(card.width - input.width) < 1.5,
      `${selector} is as wide as the composer (card ${card.x} + ${card.width}, composer ${input.x} + ${input.width})`);
    assert.ok(card.bottom <= input.y + 0.5, `${selector} sits above the composer`);
  };
  const uncut = async scope => assert.deepEqual(await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} button, ${scope} h3, ${scope} p`)})]
    .filter(node => node.scrollWidth > node.clientWidth + 1 && !node.matches('.decision-row, .decision-row *')).map(node => node.textContent)`), [], 'no words are cut off');
  const title = '#272 Push alerts from the computer to the phone';

  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin });
  await wait('.decision-summary');
  assert.equal(await textOf('.decision-summary'), '6 questions for youNothing changes until you send your answers.Answer');
  await shot('01-reply');
  const restingHeight = await composerHeight();

  await clickText('.decision-summary', 'Answer: Task cleanup');
  await wait('.decision-dock.is-question');
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.decision-dock')`), true, 'opening moves focus to the card');
  assert.equal(await where(), '1 of 6');
  assert.equal(await textOf('.composer-placeholder'), 'Ask about this question');
  assert.equal(await composerHeight(), restingHeight, 'the composer keeps its height');
  assert.equal(await exists('.decision-dock [aria-label="Previous question"]'), false);
  assert.equal(await textOf('.decision-choices .is-prominent'), 'Keep open');
  await sameAsComposer('.decision-dock');
  await shot('02-question');

  // Close removes the card completely, and the reply is the way back.
  await press('Escape');
  await until(gone, 'card closed');
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Answer: Task cleanup');
  await type('Already drafted');
  await clickText('.decision-summary', 'Answer: Task cleanup');
  await wait('.decision-dock.is-question');
  assert.equal(await exists('.decision-quote'), false, 'an earlier draft does not hide the card');
  await clearComposer();
  await type('!ls');
  assert.equal(await exists('.decision-dock.is-question'), true, 'a command is not a question about the card');
  await clearComposer();

  // Typing swaps the card for a quote, and clearing the draft brings the card back.
  await type('What is missing');
  await wait('.decision-quote');
  assert.equal(await exists('.decision-dock'), false);
  assert.equal(await textOf('.decision-quote'), `Asking about${title}`);
  for (const key of ['1', 's']) await press(key);
  assert.equal(await composerHeight(), restingHeight);
  await sameAsComposer('.decision-quote');
  await shot('03-asking');
  await clearComposer();
  await at('1 of 6');
  assert.equal(await evaluate(`document.querySelectorAll('.decision-choices [aria-pressed="true"]').length`), 0, 'composer typing marks nothing');

  // Dropping the quote sends the message unquoted.
  await type('Unrelated note');
  await clickText('.decision-quote', 'Stop asking about this question');
  await until(gone, 'quote closed');
  await until(() => evaluate(`document.activeElement === document.querySelector('.composer-editor')`), 'composer focus');
  await press('Enter');
  await until(() => sent.length === 1, 'plain message');
  assert.equal(sent[0], 'Unrelated note');
  await until(async () => await composerText() === '', 'draft cleared');

  await clickText('.decision-summary', 'Answer: Task cleanup');
  await type('What is missing');
  rejectSend = true;
  await press('Enter');
  await until(async () => await composerText() === 'What is missing' && await exists('.decision-quote'), 'a rejected send restores draft and quote');
  rejectSend = false;
  await clickText('body', 'Dismiss message');
  await until(() => evaluate(`!document.querySelector('.send-button').disabled`), 'send enabled');
  await click('.send-button');
  await until(() => sent.length === 2, 'question sent');
  assert.equal(sent[1], `About “${title}”:\nWhat is missing`);
  await wait('.decision-return');
  assert.equal(await textOf('.decision-return'), 'Back to question 1 of 6');
  assert.equal(await textOf('.composer-placeholder'), 'Ask, build, or explore…');
  await sameAsComposer('.decision-return');
  await shot('04-back-to-question');
  await clickText('.decision-return', 'Back to question 1 of 6');
  await at('1 of 6');

  // Details, then the full task and back.
  await clickText('.decision-dock', 'Details');
  await until(async () => (await textOf('.decision-detail')).includes('Parked until'), 'task details');
  const reading = await box('.decision-detail'), floating = await box('.decision-choices.is-floating');
  assert.ok(floating.y > reading.y && floating.bottom <= reading.bottom + 1, 'choices float over the text');
  await shot('05-details');
  await clickText('.decision-dock', 'Open full task');
  await until(() => evaluate(`document.querySelector('.tasks-detail-panel textarea')?.value === ${JSON.stringify(title)}`), 'full task in Tasks');
  assert.equal(await textOf('.tasks-heading h1'), 'All tasks');
  assert.equal(await exists('[aria-label="Quick add task"]'), false);
  await shot('06-full-task');
  await clickText('.mode-switcher', 'Code');
  await wait('.decision-dock.is-detail');
  await clickText('.decision-dock', 'Back to question');

  // Answer the run: keys 1 to 3 and S while the card has focus, buttons otherwise.
  await clickText('.decision-dock', 'Keep open');
  await at('2 of 6');
  await press('2');
  await at('3 of 6');
  await clickText('.decision-dock', 'Previous question');
  await at('2 of 6');
  assert.equal(await textOf('.decision-choices .is-prominent'), 'Close task');
  assert.equal(await evaluate(`!!document.querySelector('.decision-choices .is-prominent svg')`), true, 'the chosen answer is ticked');
  await shot('07-answered-question');
  await press('2');
  await at('3 of 6');
  await press('2');
  await at('4 of 6');
  await press('2');
  await at('5 of 6');
  await clickText('.decision-dock', '5 of 6');
  await wait('.decision-dock.is-answers');
  await shot('08-answers-part-way');
  await type('Sent from the answers card');
  assert.equal(await exists('.decision-quote'), false, 'the answers are not one question to quote');
  await press('Enter');
  await until(() => sent.length === 3, 'message from the answers card');
  assert.equal(sent[2], 'Sent from the answers card');
  await until(gone, 'answers card gets out of the way of the reply');
  await clickText('.decision-summary', 'Continue: Task cleanup');
  await at('5 of 6');
  await press('2');
  await at('6 of 6');
  assert.equal(await evaluate(`document.querySelectorAll('.decision-choices button').length`), 4);
  const row = await evaluate(`[...document.querySelectorAll('.decision-choices button')].map(node => Math.round(node.getBoundingClientRect().y))`);
  assert.ok(row[0] === row[1] && row[1] === row[2] && row[3] > row[2], 'three choices in a row, Skip below');
  await uncut('.decision-dock');
  await shot('09-three-choices-long-text');
  await press('3');
  await wait('.decision-dock.is-answers');
  assert.equal(await textOf('.decision-send button'), 'Send and close 3 tasks');
  assert.equal(await evaluate(`document.querySelectorAll('.decision-row-answer.is-closing').length`), 3);
  await sameAsComposer('.decision-dock');
  await shot('10-answers');
  assert.deepEqual(taskCalls, [], 'nothing changes before Send');

  // One task fails and one repeats: say why, keep the card, send nothing.
  await clickText('.decision-dock', 'Send and close 3 tasks');
  await until(async () => (await textOf('.decision-dock')).includes('Not closed: Tasks request failed (503).'), 'failure shown');
  await until(async () => (await textOf('.decision-dock')).includes('This task repeats'), 'repeating task reported');
  assert.equal(sent.length, 3, 'nothing is sent while a task is still open');
  assert.deepEqual(taskCalls.map(call => call.join(' ')), [`taskCommentCreate ${id(2)}`, `taskComplete ${id(2)} completed`, `taskComplete ${id(3)} completed`]);
  assert.equal(await textOf('.decision-summary [role="status"]'), '1 task closed. Your answers are not sent yet.');
  await shot('11-close-failed');

  await clickText('.decision-dock', '#501 Weekly release checkClose task');
  await at('4 of 6');
  await press('s');
  await wait('.decision-dock.is-answers');
  assert.equal(await textOf('.decision-send button'), 'Send and close 1 task');
  // A draft in the composer stays where it is, and a second press while it runs does nothing.
  await type('Half written');
  await evaluate(`(() => { const button = document.querySelector('.decision-send button'); button.click(); button.click(); })()`);
  await until(() => sent.length === 4, 'answers sent');
  await until(gone, 'card closed after sending');
  assert.equal(await composerText(), 'Half written');
  await clearComposer();
  assert.match(sent[3], /^Decisions for “Task cleanup”:[\s\S]*Close task \(2\)[\s\S]*Skipped \(1\)[\s\S]*2 tasks were closed from the app\.$/);
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(sent.length, 4);
  assert.equal(taskCalls.filter(call => call[0] === 'taskComplete' && call[1] === id(2)).length, 1, 'a closed task is not closed again');
  assert.equal(await textOf('.decision-summary'), '6 questions for youAnswers sent. 2 tasks closed.See answersReopen 2 tasks');
  await shot('12-sent');

  await clickText('.decision-summary', 'Reopen 2 tasks');
  await until(() => tasks.get(id(2)).status === 'pending' && tasks.get(id(3)).status === 'pending', 'reopened');
  await until(async () => await textOf('.decision-summary') === '6 questions for youAnswers sent.See answers', 'reopened line');
  await shot('13-reopened');

  await call('Page.reload');
  await wait('.decision-summary');
  await until(async () => await textOf('.decision-summary') === '6 questions for youAnswers sent.See answers', 'sent survives restart');

  await call('Emulation.setDeviceMetricsOverride', { width: 820, height: 560, deviceScaleFactor: 1, mobile: false });
  await clickText('.decision-summary', 'See answers: Task cleanup');
  await wait('.decision-dock.is-answers');
  const inside = async () => {
    const dock = await box('.decision-dock'), input = await box('.composer-input'), chat = await box('.chat-panel');
    assert.ok(dock.y >= chat.y && dock.bottom <= input.y && input.bottom <= chat.bottom, 'a small window keeps card and composer inside the conversation');
    assert.equal(await evaluate(`(() => { const card = document.querySelector('.decision-dock').getBoundingClientRect();
      return [...document.querySelectorAll('.decision-choices button, .decision-send button')].every(button => { const r = button.getBoundingClientRect(); return r.bottom <= card.bottom && r.top >= card.top; }); })()`), true, 'buttons stay visible');
  };
  await inside();
  await shot('14-small-answers');
  await clickText('.decision-dock', `${longTitle}Ship desktop now, phone later.`);
  await at('6 of 6');
  await inside();
  await uncut('.decision-dock');
  await sameAsComposer('.decision-dock');
  await shot('15-small-long-question');

  assert.deepEqual(exceptions, []);
  console.log(`PASS: decision cards in the built renderer. Screenshots in ${output}`);
} finally {
  socket?.close(); child?.kill();
  for (const response of clients) response.end();
  server.close(); workbench.close();
  await new Promise(resolve => setTimeout(resolve, 300));
  await rm(profile, { recursive: true, force: true });
}
