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

const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/chat-check', import.meta.url));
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
let hold = false, release, historyReads = 0, showWorkspace = false;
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
connection.view.account = { id: owner, name: 'Alex Morgan', email: 'alex@example.test' };
const chat = chatFixture(owner, event => { for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`); });
const linkedComment = { id: uuidv7(), taskId: rows[0].id, userId: owner, source: 'user', authorKind: 'human', authorName: 'Sam Rivera', content: 'A linked task discussion.', createdAt: now, updatedAt: now };
comments.push(linkedComment);
chat.history.push({ ...chat.quoted, id: uuidv7(), content: 'Please check the navigation task.', taskId: rows[0].id, commentId: linkedComment.id });
// These fixtures exercise an existing account; onboarding has its own acceptance check.
const bridge = `localStorage.setItem('desktop-onboarding:${owner}', 'done'); const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
async request(method, input) { const response = await fetch('/bridge', { method: 'POST', body: JSON.stringify({method, input}) });
const result = await response.json(); if (!response.ok) throw Error(result.error); return result; } };`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); clients.add(response); request.on('close', () => clients.delete(response)); return; }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      const result = method === 'connection' ? connection.view : method === 'takeControl' ? settings.takeControl()
        : settings.methods.has(method) ? await settings.service.call(method, input)
        : method.startsWith('chat') ? await chat.service.call(method, input)
        : method === 'personProfile' ? await chat.service.call('chatProfile', input)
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
try {
  workbench.reconcile(); await workbench.refresh();
  child = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => console.error(error));
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timed out: ' + method)); }, 15000); pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } }); socket.send(JSON.stringify({ id, method, params })); });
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
  const mode = label => evaluate(`([...document.querySelectorAll('.mode-switcher button')].find(b=>b.querySelector('span')?.textContent===${JSON.stringify(label)})).click()`);
  const press = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode, modifiers });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode, modifiers });
  };
  const waitFor = selector => until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`));
  const screenshot = async name => { const result = await call('Page.captureScreenshot'); await writeFile(path.join(output, `${name}.png`), Buffer.from(result.data, 'base64')); };
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin }); await waitFor('.welcome');
  await until(() => evaluate(`document.querySelectorAll('.chat-conversation').length === 2`));
  if (process.argv.includes('--find-only')) {
    await mode('Tasks'); await waitFor('.task-row'); await button('New task');
    await text('[aria-label="New task"]', 'Keep this task draft');
    await press('f', 70, 4);
    assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Search all tasks');
    assert.equal(await evaluate(`document.querySelector('[aria-label="New task"]').value`), 'Keep this task draft');
    await mode('Chat');
    await press('f', 70, 4);
    assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Search conversations');
    await click('.chat-conversation');
    await until(() => evaluate(`[...document.querySelectorAll('.chat-bubble p')].some(p => p.textContent === 'Please check the navigation task.')`));
    await text('.chat-composer textarea', 'Keep this conversation draft');
    await evaluate(`document.querySelector('.chat-composer textarea').focus(); document.activeElement.setSelectionRange(0, 4)`);
    await press('f', 70, 4);
    await text('.conversation-find input', 'navigation task');
    await until(() => evaluate(`document.querySelector('.conversation-find-count').textContent === '1 of 1'`));
    assert.equal(await evaluate(`[...CSS.highlights.get('lucidity-find-current')][0].toString()`), 'navigation task');
    await press('Escape', 27);
    assert.deepEqual(await evaluate(`[document.activeElement.value, document.activeElement.selectionStart, document.activeElement.selectionEnd]`), ['Keep this conversation draft', 0, 4]);
    await press('f', 70, 4);
    await click('.chat-conversation:not([aria-current])');
    assert.equal(await evaluate(`!!document.querySelector('.conversation-find')`), false);
    console.log('PASS: Tasks search focus, Chat Find, draft selection and conversation switching.');
  } else {
  assert.equal(chat.reads, 0, 'hidden Chat does not clear unread');
  showWorkspace = true; await workbench.refresh(); await waitFor('.composer-editor');
  await text('.composer-editor', 'Keep this Code draft');
  const composerStyle = `(() => { const style = getComputedStyle(document.querySelector('.composer-input')); return [style.borderRadius, style.backgroundImage, style.boxShadow]; })()`;
  const codeComposerStyle = await evaluate(composerStyle);
  await mode('Tasks'); await waitFor('.task-row'); await button('New task');
  await text('[aria-label="New task"]', 'Keep this task draft');
  await mode('Chat');
  assert.equal(await evaluate(`document.querySelector('.chat-welcome').textContent`), 'New chat');
  await text('[aria-label="Search conversations"]', 'no matching person');
  await until(() => evaluate(`document.querySelectorAll('.chat-conversation').length === 0`));
  await click('[aria-label="Clear conversation search"]');
  await until(() => evaluate(`document.querySelectorAll('.chat-conversation').length === 2`));
  assert.equal(await evaluate(`document.activeElement === document.querySelector('[aria-label="Search conversations"]')`), true);
  await screenshot('chat-empty');
  const newChatSearch = '#new-chat-search';
  await click('.chat-welcome button'); await waitFor('.new-chat-results [data-chat-result]');
  await until(() => evaluate(`document.activeElement.matches(${JSON.stringify(newChatSearch)})`));
  await screenshot('new-chat-direct');
  await text(newChatSearch, 'Taylor C');
  await until(() => evaluate(`document.querySelectorAll('.new-chat-results [data-chat-result]').length === 1`));
  await press('ArrowDown', 40);
  assert.ok(await evaluate(`document.activeElement.textContent.includes('Taylor Chen')`));
  await press('ArrowUp', 38);
  assert.ok(await evaluate(`document.activeElement.matches(${JSON.stringify(newChatSearch)})`));
  await press('Escape', 27);
  await until(() => evaluate(`!document.querySelector('.new-chat-dialog') && document.activeElement.matches('.chat-welcome button')`));
  chat.holdPrivate();
  await click('.chat-welcome button'); await waitFor('.new-chat-results [data-chat-result]');
  await text(newChatSearch, '@SAM'); await press('Enter', 13);
  await waitFor('.chat-message');
  await until(() => chat.reads > 0);
  await until(() => evaluate(`!document.querySelector('.chat-thread .chat-error')`));
  assert.equal(await evaluate(`document.querySelectorAll('.chat-message').length`), 50);
  await until(() => chat.privateReads === 1);
  const bottomGap = `(() => { const el = document.querySelector('.chat-history'); return el.scrollHeight - el.scrollTop - el.clientHeight; })()`;
  await until(async () => await evaluate(bottomGap) < 2);
  chat.releasePrivate();
  await waitFor('.chat-private-content');
  await until(async () => await evaluate(bottomGap) < 2);
  assert.equal(chat.privateReads, 1, 'opening your conversation reads your private reply inline');
  assert.equal(await evaluate(`document.querySelector('.chat-private-content').textContent`), chat.privateText);
  assert.equal(await evaluate(`document.querySelector('.chat-private-reply small').textContent`), 'Private to you');
  assert.equal(chat.shares, 0, 'displaying your private reply never publishes it');
  assert.equal(chat.history.some(row => row.content === chat.privateText), false);
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), false);
  assert.deepEqual(await evaluate(`(() => { const style = getComputedStyle(document.querySelector('.chat-composer')); return [style.borderRadius, style.backgroundImage, style.boxShadow]; })()`), codeComposerStyle, 'Chat shares the Code composer surface');
  assert.equal(await evaluate(`document.querySelector('.chat-search').contains(document.querySelector('[aria-label="New chat"]')) && document.querySelector('.chat-search').contains(document.querySelector('[aria-label="Refresh conversations"]'))`), true);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.chat-conversation.selected')).boxShadow`), 'none');
  assert.equal(await evaluate(`!!document.querySelector('.chat-sidebar h1, .chat-handle')`), false);
  assert.equal(await evaluate(`document.querySelector('.chat-history').textContent.includes('Your private reply is ready.')`), false);
  await until(() => evaluate(`document.querySelector('.chat-composer-tip').textContent === '@lucid for a private AI reply'`));
  assert.equal(await evaluate(`document.querySelector('.chat-composer').contains(document.querySelector('.chat-composer-tip'))`), false, 'tip sits below the composer');
  await screenshot('chat-wide');
  await evaluate(`document.querySelector('.chat-private-reply').previousElementSibling.scrollIntoView({block:'start'})`);
  await screenshot('chat-private-inline');
  await evaluate(`document.querySelector('.chat-history').scrollTop = document.querySelector('.chat-history').scrollHeight`);
  chat.updateInvocation(chat.waitingMessage, { status: 'running', detail: 'Working' });
  await waitFor('.chat-lucid-feedback canvas');
  const statusSelector = `[data-message-id="${chat.waitingMessage.id}"] + .chat-lucid-status`;
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(statusSelector)})?.textContent.includes('Lucid is working')`), true);
  await text('.chat-composer textarea', 'I can keep chatting while Lucid works');
  await screenshot('chat-lucid-working');
  await text('.chat-composer textarea', '');
  chat.updateInvocation(chat.waitingMessage, { status: 'failed', detail: 'Lucid could not finish this run. Send a new request to try again.' });
  await until(() => evaluate(`document.querySelector('.chat-history [role="alert"]')?.textContent.includes('could not finish')`));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(statusSelector)})?.textContent.includes('new @lucid message')`), true);
  assert.equal(await evaluate(`!!document.querySelector('.chat-lucid-feedback canvas')`), false);
  const feedbackBounds = await evaluate(`(() => { const row = document.querySelector(${JSON.stringify(statusSelector)}); const source = row.previousElementSibling; return { status: row.getBoundingClientRect().toJSON(), source: source.getBoundingClientRect().toJSON() }; })()`);
  assert.ok(Math.abs(feedbackBounds.status.right - feedbackBounds.source.right) < 2, 'status aligns with the source message');
  assert.ok(feedbackBounds.status.top >= feedbackBounds.source.bottom, 'status follows the source message');
  await screenshot('chat-lucid-error');
  chat.updateInvocation(chat.waitingMessage, { status: 'stopped' });
  await until(() => evaluate(`!document.querySelector('.chat-history [role="alert"]')`));
  await until(() => evaluate(`document.querySelector('.chat-composer-tip').textContent === ''`));
  await button('Open comment'); await waitFor('.task-referenced-comment');
  await until(() => evaluate(`document.querySelector('.task-referenced-comment')?.textContent.includes('A linked task discussion.')`));
  await click('.chat-task-panel [aria-label="Close task"]');
  await button('Private follow-up'); await waitFor('.chat-report textarea');
  await text('.chat-report input[type="date"]', '2026-12-01'); await text('.chat-report input[type="time"]', '09:30');
  await button('Save private follow-up'); await until(() => chat.calls.some(call => call.path.includes('/followups/') && call.method === 'PUT'));
  await until(() => evaluate(`document.querySelector('dialog')?.textContent.includes('Saved privately.')`));
  await button('Mark resolved'); await until(() => chat.calls.some(call => call.body.action === 'resolve'));
  await click('dialog [aria-label="Close dialog"]');
  await button('Choose repository'); await button('Desktop workspace');
  await until(() => chat.calls.some(call => call.path.endsWith('/change')));
  await button('Allow repository routing'); await until(() => chat.calls.some(call => call.path.endsWith('/consent') && call.body.granted));
  await click('dialog [aria-label="Close dialog"]');
  await evaluate(`document.querySelector('.chat-history').scrollTop = document.querySelector('.chat-history').scrollHeight`);
  await click(`[data-message-id="${chat.quoted.id}"] .chat-message-actions button:last-of-type`);
  await waitFor('.chat-report'); await button('Submit report'); await button('Done');
  assert.ok(chat.calls.some(call => call.path.endsWith('/reports') && call.body.messageId === chat.quoted.id));

  await text('.chat-composer textarea', 'Keep this conversation draft');
  assert.equal(await evaluate(`document.querySelector('.chat-composer-tip').textContent`), '', 'typing hides optional tips immediately');
  await mode('Tasks'); assert.equal(await evaluate(`document.querySelector('[aria-label="New task"]').value`), 'Keep this task draft');
  await mode('Code'); assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
  await mode('Chat'); assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), 'Keep this conversation draft');
  await evaluate(`document.querySelectorAll('.chat-conversation')[1].click()`); await until(() => evaluate(`document.querySelector('.chat-thread').getAttribute('aria-label').includes('Taylor')`));
  await text('.chat-composer textarea', 'Taylor draft');
  await click('.chat-conversation'); await until(() => evaluate(`document.querySelector('.chat-composer textarea').value === 'Keep this conversation draft'`));
  await text('.chat-composer textarea', 'Keyboard message');
  await evaluate(`document.querySelector('.chat-composer textarea').focus(); document.querySelector('.chat-composer textarea').setSelectionRange(16,16)`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8, text: '\r', unmodifiedText: '\r' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
  assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), 'Keyboard message\n');
  assert.equal(chat.history.some(row => row.content === 'Keyboard message'), false);
  chat.holdSend();
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor('.chat-outgoing');
  assert.equal(await evaluate(`document.querySelector('.chat-outgoing .chat-bubble').textContent`), 'Keyboard message');
  assert.equal(await evaluate(`!!document.querySelector('.chat-outgoing .chat-send-status')`), false, 'optimistic send has no status warning');
  assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), '');
  chat.releaseSend();
  await until(() => chat.history.some(row => row.content === 'Keyboard message'));
  await until(() => evaluate(`!document.querySelector('.chat-outgoing')`));
  assert.equal(await evaluate(`document.querySelector('.chat-history').textContent.includes('unexpected response')`), false);
  assert.equal(chat.calls.filter(call => call.method === 'POST' && call.path.endsWith('/messages') && call.body.content === 'Keyboard message').length, 1);
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.chat-composer textarea')`), true);
  chat.lose(); await text('.chat-composer textarea', 'A reliable message'); await click('[aria-label="Send message"]');
  await until(() => evaluate(`document.querySelector('.chat-send-status')?.textContent.includes('Response lost')`));
  await button('Retry send'); await until(() => evaluate(`!document.querySelector('.chat-outgoing')`));
  assert.equal(chat.history.filter(row => row.content === 'A reliable message').length, 1);
  const sentMessage = chat.history.find(row => row.content === 'A reliable message'); chat.read(sentMessage.id);
  await until(() => evaluate(`document.querySelector('[data-message-id="${sentMessage.id}"]')?.textContent.includes('Seen')`));
  chat.typing(); await until(() => evaluate(`document.querySelector('.chat-typing')?.textContent.includes('Sam Rivera is typing')`));
  await until(() => evaluate(`document.querySelector('.chat-typing')?.textContent === ''`));
  await click(`[data-message-id="${chat.quoted.id}"] [aria-label^="Reply to"]`);
  await text('.chat-composer textarea', 'Quoted reply'); await click('[aria-label="Send message"]');
  await until(() => chat.history.some(row => row.content === 'Quoted reply'));
  assert.equal(chat.history.find(row => row.content === 'Quoted reply').replyToId, chat.quoted.id);
  await until(() => evaluate(`!!document.querySelector('.chat-message:last-child') || !!document.querySelector('.chat-quote')`));
  await click('.chat-quote'); await waitFor('.chat-reference-text');
  assert.equal(await evaluate(`document.querySelector('.chat-reference-text').textContent`), chat.quoted.content);
  await click('dialog[open] [aria-label="Close dialog"]');
  assert.equal(chat.shares, 0);
  chat.loseShare();
  await button('Share reply');
  await until(() => evaluate(`document.querySelector('.chat-private-reply [role="alert"]')?.textContent.includes('Sharing response lost')`));
  assert.equal(await evaluate(`document.querySelector('.chat-private-content').textContent`), chat.privateText, 'a failed share keeps the private answer');
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), false, 'sharing stays inline');
  await button('Share reply');
  await until(() => evaluate(`!document.querySelector('.chat-private-reply') && !document.querySelector('.chat-history-more').disabled`));
  assert.equal(chat.shares, 1, 'retrying a lost share response creates only one public copy');
  assert.equal(chat.history.filter(row => row.content === chat.privateText).length, 1);
  assert.equal(await evaluate(`document.querySelectorAll('.chat-bubble').length > 0 && document.querySelector('.chat-history').textContent.includes(${JSON.stringify(chat.privateText)})`), true);
  await screenshot('chat-shared-reply');
  const historyPoint = await evaluate(`(() => { const r = document.querySelector('.chat-history').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...historyPoint, deltaX: 0, deltaY: -100000 });
  await until(() => evaluate(`document.querySelector('.chat-history').scrollTop === 0 && !document.querySelector('.chat-history-more').disabled`));
  const historyAnchor = await evaluate(`(() => { const first = document.querySelector('.chat-message'); return { id: first.dataset.messageId, top: first.getBoundingClientRect().top, count: document.querySelectorAll('.chat-message').length }; })()`);
  await button('Load earlier messages'); await until(() => evaluate(`document.querySelectorAll('.chat-message').length > ${historyAnchor.count}`));
  const restoredTop = await evaluate(`document.querySelector('[data-message-id="${historyAnchor.id}"]').getBoundingClientRect().top`);
  assert.ok(Math.abs(restoredTop - historyAnchor.top) < 2, `history anchor moved from ${historyAnchor.top} to ${restoredTop}`);
  const incoming = chat.incoming('A new message while you read history.');
  await until(() => evaluate(`!!document.querySelector('[data-message-id="${incoming.id}"]')`));
  await new Promise(resolve => setTimeout(resolve, 1700)); assert.equal(chat.visibleReads.has(incoming.id), false, 'reading history does not clear a new message');
  await button('Latest messages'); await until(() => chat.visibleReads.has(incoming.id));
  const historyTop = `document.querySelector('.chat-history').scrollTop`;
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...historyPoint, deltaX: 0, deltaY: -500 });
  await until(() => evaluate(`${historyTop} < document.querySelector('.chat-history').scrollHeight - document.querySelector('.chat-history').clientHeight - 200`));
  const readingTop = await evaluate(historyTop);
  await text('.chat-composer textarea', 'Sent while reading history'); await click('[aria-label="Send message"]');
  await until(() => evaluate(`document.querySelector('.chat-history').textContent.includes('Sent while reading history')`));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await evaluate(historyTop), readingTop, 'sending while reading history leaves the scroll position alone');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Latest messages'))`), true, 'the jump button stays available');
  await button('Latest messages');
  await until(() => evaluate(`document.querySelector('.chat-history').scrollHeight - ${historyTop} - document.querySelector('.chat-history').clientHeight < 40`));
  await text('.chat-composer textarea', 'Sent at the bottom'); await click('[aria-label="Send message"]');
  await until(() => evaluate(`document.querySelector('.chat-history').textContent.includes('Sent at the bottom') && document.querySelector('.chat-history').scrollHeight - ${historyTop} - document.querySelector('.chat-history').clientHeight < 40`));
  await mode('Code'); const hiddenReads = chat.reads; chat.incoming('Waiting while you code.');
  await new Promise(resolve => setTimeout(resolve, 1700)); assert.equal(chat.reads, hiddenReads);
  await mode('Chat'); await until(() => chat.reads > hiddenReads);
  await button('Profile'); await until(() => evaluate(`document.querySelector('.chat-profile-panel')?.textContent.includes('Example Studio')`));
  await screenshot('chat-profile');
  await click('[aria-label="Profile actions"]'); await button('Report profile');
  await until(() => evaluate(`document.querySelector('dialog[open]')?.textContent.includes('Report profile')`));
  await click('dialog [aria-label="Close dialog"]');
  await click('[aria-label="Profile actions"]'); await button('Remove connection');
  await until(() => evaluate(`document.activeElement?.getAttribute('aria-label')==='Confirm removal'`));
  await button('Cancel');
  await click('[aria-label="Profile actions"]'); await button('Block'); assert.equal(await evaluate(`document.querySelector('.chat-confirm').textContent.includes('removes your connection')`), true);
  await button('Confirm block'); await until(() => evaluate(`document.querySelector('.chat-profile-panel')?.textContent.includes('You blocked this person')`));
  await click('[aria-label="Close profile"]');
  await until(() => evaluate(`document.querySelector('[aria-label="Send message"]').disabled && document.querySelector('.chat-thread').textContent.includes('You blocked this person')`));
  await button('Profile'); await button('Unblock'); await button('Connect'); await until(() => evaluate(`document.querySelector('.chat-profile-panel').textContent.includes('Cancel pending request')`));
  // The peer accepts outside this client; the next profile refresh reads the live relationship.
  chat.connections.find(row => row.user.id === chat.bob.id).status = 'accepted';
  await click('[aria-label="Close profile"]'); await button('Profile'); await button('Message');
  await until(() => evaluate(`!document.querySelector('.chat-profile-panel')`));
  await click('[aria-label="New chat"]'); await button('Accept'); await until(() => chat.connections.find(row => row.user.id === chat.dana.id).status === 'accepted');
  chat.holdPerson();
  await text(newChatSearch, '@averyr');
  await until(() => chat.calls.some(row => row.path === '/api/users/by-handle/averyr'));
  await text(newChatSearch, '@missingperson');
  await until(() => evaluate(`document.querySelector('.new-chat-results [role="status"]')?.textContent === 'No matching people.'`));
  chat.fail(true); await text(newChatSearch, '@caseym');
  await until(() => evaluate(`document.querySelector('.new-chat-results [role="alert"]')?.textContent.includes('interrupted')`));
  chat.fail(false); await button('Retry search');
  await until(() => evaluate(`document.querySelector('.new-chat-results [data-chat-result]')?.textContent.includes('Casey Morgan-Washington')`));
  chat.releasePerson();
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(await evaluate(`document.querySelector('.new-chat-results').textContent.includes('Avery Rhodes')`), false, 'late lookups cannot replace the current result');
  await screenshot('new-chat-search');
  assert.ok(await evaluate(`(() => { const results = document.querySelector('.new-chat-results'); return results.scrollWidth <= results.clientWidth; })()`), 'a long name wraps inside the search results');
  assert.ok(await evaluate(`document.activeElement.matches(${JSON.stringify(newChatSearch)})`), 'retry restores search focus');
  await press('Enter', 13);
  await until(() => evaluate(`document.querySelector('.chat-profile-panel')?.textContent.includes('Casey Morgan-Washington')`));
  await button('Connect');
  await until(() => evaluate(`document.querySelector('.chat-profile-panel')?.textContent.includes('Cancel pending request')`));
  await click('[aria-label="Close profile"]');
  await text('.chat-composer textarea', 'Saved for later');
  await call('Page.reload'); await waitFor('.chat-conversation'); await click('.chat-conversation');
  await until(() => evaluate(`document.querySelector('.chat-composer textarea')?.value === 'Saved for later'`));
  // Native browser zoom shrinks the CSS viewport; 769×500 at 1.3x represents a 1000×650 window.
  // CSS body.zoom leaves vh units unchanged and does not emulate native zoom.
  for (const [width, height, scale, name] of [[1440, 960, 1, 'chat-wide-final'], [769, 500, 1.3, 'chat-zoom'], [520, 820, 1, 'chat-narrow']]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await evaluate(`document.querySelector('.chat-history').scrollTop = document.querySelector('.chat-history').scrollHeight`);
    await new Promise(resolve => setTimeout(resolve, 150));
    const bounds = await evaluate(`(() => { const c = document.querySelector('.chat-composer').getBoundingClientRect(), s = document.querySelector('[aria-label="Send message"]').getBoundingClientRect(); return { right:c.right, bottom:c.bottom, sendRight:s.right, sendBottom:s.bottom, width:innerWidth, height:innerHeight, overflow:document.documentElement.scrollWidth > innerWidth }; })()`);
    await screenshot(name);
    assert.equal(bounds.overflow, false, name); assert.ok(bounds.bottom <= height + 1 && bounds.right <= width + 1 && bounds.sendBottom <= height + 1 && bounds.sendRight <= width + 1, `${name}: ${JSON.stringify(bounds)}`);
  }
  await text('.chat-composer textarea', Array.from({ length: 24 }, (_, index) => `Draft line ${index + 1}`).join('\n'));
  const multiline = await evaluate(`(() => { const input = document.querySelector('.chat-composer textarea'), send = document.querySelector('.chat-composer [aria-label="Send message"]'), history = document.querySelector('.chat-history'); return {scrolls:input.scrollHeight > input.clientHeight, sendBottom:send.getBoundingClientRect().bottom, height:innerHeight, historyHeight:history.clientHeight}; })()`);
  assert.ok(multiline.scrolls && multiline.sendBottom <= multiline.height && multiline.historyHeight > 100, JSON.stringify(multiline));
  await text('.chat-composer textarea', 'Saved for later');
  await click('[aria-label="Back to conversations"]'); await screenshot('chat-narrow-list');
  await click('.chat-conversation'); await until(() => evaluate(`document.querySelector('.chat-composer textarea').value === 'Saved for later'`));
  chat.fail(true); await click('[aria-label="Refresh conversations"]'); await until(() => evaluate(`document.querySelector('.chat-sidebar .chat-error')?.textContent.includes('interrupted')`));
  chat.fail(false); await click('[aria-label="Refresh conversations"]'); await until(() => evaluate(`!document.querySelector('.chat-sidebar .chat-error')`));
  await click('[aria-label="Back to conversations"]');
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  if (!chat.connections.some(row => row.user.id === chat.bob.id && row.status === 'accepted')) {
    chat.connections.push({ id: uuidv7(), user: chat.bob, status: 'accepted', direction: 'outgoing', createdAt: new Date().toISOString() });
  }
  await click('.chat-search [aria-label="New chat"]');
  await button('New group');
  await waitFor('.new-chat-row[aria-pressed]');
  const pickerFits = await evaluate(`(() => {
    const row = document.querySelector('.new-chat-row[aria-pressed]');
    const avatar = row.querySelector('.person-avatar').getBoundingClientRect();
    const check = row.querySelector('.new-chat-checkbox').getBoundingClientRect();
    return avatar.width === avatar.height && check.left > avatar.right && check.y < avatar.bottom;
  })()`);
  assert.ok(pickerFits, 'contact avatar and checkbox fit on the same row');
  await text('.new-chat-group-name input', 'Design review');
  for (const name of [chat.bob.name, chat.carol.name]) {
    await evaluate(`[...document.querySelectorAll('.new-chat-row[aria-pressed]')].find(row => row.textContent.includes(${JSON.stringify(name)})).click()`);
  }
  await press('Escape', 27);
  await until(() => evaluate(`document.querySelector('dialog[open]').getAttribute('aria-label') === 'New chat'`));
  await button('New group');
  assert.equal(await evaluate(`document.querySelectorAll('.new-chat-row[aria-pressed="true"]').length`), 2);
  assert.equal(await evaluate(`document.querySelector('.new-chat-group-name input').value`), 'Design review');
  await screenshot('new-chat-group');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await call('Emulation.setDeviceMetricsOverride', { width: 380, height: 420, deviceScaleFactor: 1.3, mobile: false });
  const dialogFits = await evaluate(`(() => {
    const dialog = document.querySelector('dialog[open]'), rect = dialog.getBoundingClientRect();
    const submit = dialog.querySelector('.new-chat-submit').getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight && submit.bottom <= rect.bottom;
  })()`);
  assert.ok(dialogFits, 'the group picker keeps its action in view in a narrow window at enlarged zoom');
  await screenshot('new-chat-group-narrow');
  await call('Emulation.setEmulatedMedia', { features: [] });
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await button('Start group');
  await until(() => evaluate(`document.querySelector('.chat-thread-header')?.textContent.includes('Design review')`));
  const group = [...chat.groups.values()][0];
  assert.equal(group.members.length, 3);
  assert.equal(await evaluate(`document.querySelector('.chat-history').textContent.includes('Earlier design note')`), false, 'DM history stays private');
  await call('Page.bringToFront');
  await call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate(`document.querySelector('.chat-composer textarea').focus()`);
  const groupIncoming = chat.groupIncoming(group.id, chat.bob, 'Can you review the new layout?');
  await waitFor(`[data-message-id="${groupIncoming.id}"]`);
  try {
    await until(() => chat.visibleReads.has(groupIncoming.id));
  } catch (cause) {
    await screenshot('group-incoming-failure');
    const visibility = await evaluate(`(() => {
      const row = document.querySelector('[data-message-id="${groupIncoming.id}"]');
      return { focused: document.hasFocus(), visibility: document.visibilityState,
        dialogs: [...document.querySelectorAll('dialog[open]')].map(dialog => dialog.getAttribute('aria-labelledby')),
        row: row?.getBoundingClientRect().toJSON(), viewport: document.querySelector('.chat-history')?.getBoundingClientRect().toJSON() };
    })()`);
    throw Error(`Visible group message had no receipt: ${JSON.stringify({ visibility, calls: chat.calls.filter(call => call.path.includes(group.id)).slice(-15) })}`, { cause });
  }
  await text('.chat-composer textarea', 'I can look this afternoon.');
  await click('[aria-label="Send message"]');
  await until(() => chat.history.some(row => row.conversationId === group.id && row.content === 'I can look this afternoon.'));
  const groupMessage = chat.history.find(row => row.conversationId === group.id && row.content === 'I can look this afternoon.');
  chat.groupSeen(group.id, groupMessage.id, chat.bob);
  await until(() => evaluate(`document.querySelector('[data-message-id="${groupMessage.id}"]')?.textContent.includes('Seen by Sam Rivera · 1 of 2')`));
  await screenshot('group-seen-partial');
  chat.groupSeen(group.id, groupMessage.id, chat.carol);
  await until(() => evaluate(`document.querySelector('[data-message-id="${groupMessage.id}"]')?.textContent.includes('Seen by everyone')`));
  await screenshot('group-seen-everyone');
  assert.equal(chat.calls.find(call => call.method === 'POST' && call.body.id === groupMessage.id).body.joinedVersion, group.joinedVersion);
  await click(`[data-message-id="${groupIncoming.id}"] [aria-label="Reply to ${chat.bob.name}"]`);
  await text('.chat-composer textarea', 'Draft for this membership');
  const reopenGroup = async () => {
    await call('Page.reload');
    await waitFor('.mode-switcher'); await mode('Chat');
    await until(() => evaluate(`(() => {
      const row = [...document.querySelectorAll('.chat-conversation')].find(row => row.querySelector('strong')?.textContent === 'Design review');
      if (!row) return false;
      row.click(); return true;
    })()`));
    await until(() => evaluate(`document.querySelector('.chat-thread-header')?.textContent.includes('Design review')`));
  };
  await reopenGroup();
  assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), 'Draft for this membership');
  assert.equal(await evaluate(`document.querySelector('.chat-reply-draft small').textContent`), groupIncoming.content);
  group.joinedVersion++;
  await reopenGroup();
  assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), '');
  assert.equal(await evaluate(`!!document.querySelector('.chat-reply-draft')`), false);
  await button('Members');
  await screenshot('group-members');
  if (!chat.connections.some(row => row.user.id === chat.dana.id && row.status === 'accepted')) {
    const dana = chat.connections.find(row => row.user.id === chat.dana.id);
    if (dana) dana.status = 'accepted';
    else chat.connections.push({ id: uuidv7(), user: chat.dana, status: 'accepted', direction: 'outgoing', createdAt: new Date().toISOString() });
  }
  await button('Add people');
  await waitFor('.chat-group-option input');
  await click('.chat-group-option input');
  await button('Add selected');
  await until(() => evaluate(`document.querySelector('.chat-member-list')?.textContent.includes('Jordan Lee')`));
  await button('Leave group');
  await button('Leave group');
  await until(() => evaluate(`![...document.querySelectorAll('.chat-conversation')].some(row => row.textContent.includes('Design review'))`));
  await call('Emulation.setFocusEmulationEnabled', { enabled: false });
  chat.invalidList(true); await click('[aria-label="Refresh conversations"]');
  await until(() => evaluate(`document.querySelector('.chat-sidebar .chat-error')?.textContent.includes('Chat received an unexpected response. Try again.')`));
  assert.equal(await evaluate(`document.querySelector('.chat-sidebar .chat-error').textContent.includes('invalid_type')`), false);
  await screenshot('chat-response-error');
  chat.invalidList(false); await click('.chat-sidebar .chat-error button');
  await until(() => evaluate(`!document.querySelector('.chat-sidebar .chat-error') && document.querySelectorAll('.chat-conversation').length === 2`));
  await click('.chat-conversation'); await waitFor('.chat-message');
  chat.holdPrivate(); const latePrivate = chat.privateIncoming();
  await until(() => chat.calls.some(row => row.path === `/api/lucid/invocations/${latePrivate.lucidInvocation.id}`));
  const privateReadsBeforeSwitch = chat.privateReads;
  connection.view = { ...connection.view, auth: 'signed-out', account: undefined };
  for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'connection', connection: connection.view })}\n\n`);
  await until(() => evaluate(`!document.querySelector('.chat-workspace')`));
  await evaluate(`localStorage.setItem('desktop-onboarding:${chat.bob.id}', 'done')`);
  chat.switchAccount(); connection.view = { ...connection.view, auth: 'signed-in', account: { id: chat.bob.id, name: chat.bob.name, email: 'sam@example.test' } };
  for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'connection', connection: connection.view })}\n\n`);
  await waitFor('.mode-switcher'); await mode('Chat');
  await until(() => evaluate(`(() => {
    const direct = [...document.querySelectorAll('.chat-conversation')].find(row => row.querySelector('strong')?.textContent === ${JSON.stringify(chat.me.name)});
    if (!direct) return false;
    direct.click(); return true;
  })()`));
  await waitFor('.chat-message');
  chat.releasePrivate(); await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(chat.privateReads, privateReadsBeforeSwitch, 'another account never requests the private reply');
  assert.equal(await evaluate(`document.querySelector('.chat-composer textarea').value`), '');
  assert.equal(await evaluate(`!!document.querySelector('.chat-private-reply')`), false);
  assert.equal(await evaluate(`document.querySelector('.chat-history').textContent.includes('Private to you')`), false, 'late private data never appears in another account');
  assert.equal(await evaluate(`document.querySelector('.chat-history').textContent.includes(${JSON.stringify(chat.privateText)})`), true, 'the recipient sees the explicitly shared copy');
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ passed: true, accounts: 2, privateReads: chat.privateReads, explicitShares: chat.shares, checks: ['Code/Tasks drafts', 'conversation drafts and restart', 'lost-response deduplication', 'incoming and read receipts', 'typing expiry', 'quoted replies', 'keyboard send and newline', 'linked task/comment', 'private follow-up save/resolve', 'repository choice/consent', 'message reporting', 'private visibility and explicit sharing', 'history anchoring', 'exact receipts for visible messages', 'profile context', 'block/unblock/connect/accept', 'group create/add/leave', 'partial and everyone Seen', 'narrow navigation', 'wide/narrow layouts and viewport equivalent to 130% native zoom', 'errors/retry', 'sign-out/account switch'] }, null, 2));
  console.log(`Chat acceptance passed: ${output}`);
  }
} finally {
  socket?.close(); child?.kill(); for (const response of clients) response.end(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); workbench.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {}); await rm(vaultRoot, { recursive: true, force: true });
}
