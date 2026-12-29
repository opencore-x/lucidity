/** Exercise the built renderer with the real workbench and an isolated delayed daemon. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as workbenchModule from '../src/workbench.ts';
import * as deliveryStoreModule from '../src/deliveryStore.ts';
import { CODE_TURN_TRACE_PREFIX } from '@lucidity/shared';
import { AttachmentStore } from '../../daemon/src/attachments/store.ts';
import { checkConversationFind, findRuns } from './conversation-find-check.mjs';

const { RemoteWorkbench } = workbenchModule.default ?? workbenchModule;
const { FileDeliveryStore } = deliveryStoreModule.default ?? deliveryStoreModule;
const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = fileURLToPath(new URL('../../../.context/composer-check', import.meta.url));
const findOnly = process.argv.includes('--find-only');
const traceSample = process.argv.includes('--turn-trace-sample');
const inlinePeople = process.argv.includes('--inline-people-only');
// With a dev build, capture the same transcript before the change and skip the assertions.
const inlineBefore = process.argv.includes('--before');
const avatar = (fill, initial) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${fill}"/><circle cx="32" cy="25" r="12" fill="#f1d3b5"/><path d="M10 64c2-16 12-22 22-22s20 6 22 22z" fill="#2b3a4a"/><text x="54" y="14" font-size="10" fill="#fff" text-anchor="end">${initial}</text></svg>`;
const people = {
  arjun: { id: '01900000-0000-7000-8000-0000000002a1', name: 'Arjun Mehta', handle: 'arjun', avatarUrl: '/fixture-avatar/arjun.svg' },
  priya: { id: '01900000-0000-7000-8000-0000000002a2', name: 'Priya Rao', handle: null, avatarUrl: null },
  kavya: { id: '01900000-0000-7000-8000-0000000002a3', name: 'Kavya Iyer', handle: 'kavya', avatarUrl: '/missing-avatar.png' },
  samLee: { id: '01900000-0000-7000-8000-0000000002a4', name: 'Sam Lee', handle: 'samlee', avatarUrl: null },
  samOrtiz: { id: '01900000-0000-7000-8000-0000000002a5', name: 'Sam Ortiz', handle: 'samo', avatarUrl: null },
  dev: { id: '01900000-0000-7000-8000-0000000002a6', name: 'Dev Malhotra', handle: 'dev', avatarUrl: '/fixture-avatar/dev.svg' },
};
const profileRequests = [];
const fixtureBridge = (method, input) => {
  if (method === 'chatMe') return people.dev;
  if (method !== 'personProfile') return undefined;
  profileRequests.push(input);
  if (input.id === people.dev.id) throw Error('This handle now belongs to someone else. The original sender is shown below.');
  const person = Object.values(people).find(item => item.id === input.id);
  return { ...person, bio: 'Designs the image viewer.' };
};
const fixtureRepos = [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }];
if (findOnly) fixtureRepos.push({ id: 'fixture/other', branch: 'main', allowInPlace: true });
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'browser-'));
const uploadedFiles = new AttachmentStore(path.join(profile, 'uploads'), { previews: false });
const clients = new Set();
let receive;
let rejectSend = false, rejectUpload = false;
let holdAcceptance = false, confirmSend;
let holdStartup = false, startSend;
let showOrchestrator;
const sent = [], attempted = [];
const savedPastes = new Map();
const modelRequests = [], modelPreferences = new Map();
let backgroundCatalogs;
const mcpRequests = [], usageRequests = [], accountReads = [];
let fileReads = 0;
const openedLinks = [], citationReads = [];
const fixtureFolders = [], createdFolders = [];
let gitReads = 0;
let gitFailure = false;
let fixtureChanges = { branch: 'main', head: 'fixture', files: [] };
const fixtureFiles = ['LICENSE', 'apps/mobile/LICENSE', 'apps/web/LICENSE', 'docs/License notes.md', 'src/index.ts'];
const tableFixture = [
  'Markdown rendering fixture.',
  '[File citation](/fixture/repo/src/index.ts:12:3) [Relative citation](src/index.ts#L12C3) [File URL](file:///fixture/repo/src/index.ts#L12C3) [Other worktree](/other/repo/file.ts)',
  '',
  '| Area | What to bring to desktop |',
  '| --- | --- |',
  '| **Tasks** | Inbox, projects and milestones. |',
  '| **Notes** | Markdown reading/editing, `search`, and [attachments](https://example.test/attachments). |',
  '| **Code** | Preserve escaped pipes: left\\|right. |',
  '',
  '| Left | Center | Right | Column 4 | Column 5 | Column 6 | Column 7 | Column 8 |',
  '| :--- | :---: | ---: | --- | --- | --- | --- | --- |',
  '| A | B | 123 | D | E | F | G | H |',
  '',
  '```',
  '| Keep | this as code |',
  '| --- | --- |',
  '```',
].join('\n');
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Mac mini' } } },
  subscribe(listener) { receive = listener; return () => {}; },
};
let hold = false, release, historyReads = 0;
const savedImageRequestId = '01900000-0000-7000-8000-000000000005';
let historyImage, imageReads = 0;
let replySourceMissing = false, rejectReplyLookup = false;
let queuedRuns = [], queuedImages = [], rejectWithdrawal = false, finishWithdrawal;
const queueActions = [], steers = [];
let holdSteer = false, confirmSteer;
let rejectSteer = false;
let unavailableSteer = false;
const stopRequests = [];
let confirmStop;
connection.client = { watchTurn() {}, unwatchTurn() {}, send(request) {
  if (request.kind === 'cancel') {
    stopRequests.push(request);
    confirmStop = () => {
      const run = queuedRuns.find(run => run.requestId === request.targetId);
      run.terminated = true;
      const frame = { requestId: request.targetId, seq: 2, type: 'cancelled' };
      run.frames.push(frame); receive({ type: 'frame', frame });
    };
    return;
  }
  attempted.push(request);
  if (rejectSend) throw Error('Fixture rejected this message');
  sent.push(request);
  const confirm = () => {
    receive({ type: 'frame', frame: { requestId: request.id, seq: 1, type: 'accepted' } });
    receive({ type: 'frame', frame: { requestId: request.id, seq: 2, type: 'queue_state', state: 'queued' } });
    const start = () => {
      receive({ type: 'frame', frame: { requestId: request.id, seq: 3, type: 'queue_state', state: 'running' } });
      if (traceSample) receive({ type: 'frame', frame: { requestId: request.id, seq: 4, type: 'delta', text: 'Message received.' } });
      receive({ type: 'frame', frame: { requestId: request.id, seq: traceSample ? 5 : 4, type: 'done', text: 'Message received.' } });
    };
    if (holdStartup) startSend = start; else start();
  };
  if (holdAcceptance) confirmSend = confirm; else confirm();
}, async request(request) {
  if (request.kind === 'file-upload') {
    if (rejectUpload) throw Error('Connection interrupted.');
    return { kind: 'file-upload', receipt: await uploadedFiles.command(request.command) };
  }
  if (request.kind === 'account-usage') return new Promise(resolve => accountReads.push({
    query: request.query, finish: result => resolve({ kind: 'account-usage', result }),
  }));
  if (request.kind === 'usage') return new Promise((resolve, reject) => usageRequests.push({
    provider: request.provider, reject, resolve: windows => resolve({ kind: 'usage', usage: {
      provider: request.provider, status: 'available', sampledAt: new Date().toISOString(), windows,
    } }),
  }));
  if (request.kind === 'mcp-status') return new Promise((resolve, reject) => mcpRequests.push({ request,
    resolve: servers => resolve({ kind: 'mcp-status', provider: request.provider, servers }), reject }));
  if (request.kind === 'workspace-io') {
    if (request.command.operation.action === 'read') { citationReads.push(request.command.operation.path); return { kind: 'workspace-io', result: { path: request.command.operation.path, text: Array.from({ length: 20 }, (_, i) => `// Line ${i + 1}`).join('\n'), version: 'fixture' } }; }
    if (request.command.operation.action === 'files') { fileReads++; return { kind: 'workspace-io', result: { paths: fixtureFiles, directories: fixtureFolders, truncated: false } }; }
    if (request.command.operation.action === 'createFolder') { const folder = request.command.operation.path; createdFolders.push(folder); fixtureFolders.push(folder); return { kind: 'workspace-io', result: { path: folder } }; }
    if (request.command.operation.action === 'changes') { gitReads++; if (gitFailure) throw new Error('Git status unavailable'); return { kind: 'workspace-io', result: fixtureChanges }; }
    if (request.command.operation.action === 'info') return { kind: 'workspace-io', result: { path: '/fixture/repo', runCommand: '' } };
  }
  if (request.kind === 'models' && backgroundCatalogs) {
    return { kind: 'models', provider: request.provider, models: backgroundCatalogs[request.provider] };
  }
  if (request.kind === 'models') return new Promise((resolve, reject) => modelRequests.push({ provider: request.provider,
    resolve: models => resolve({ kind: 'models', provider: request.provider, models }), reject }));
  if (request.kind === 'steer') {
    steers.push(request);
    if (holdSteer) await new Promise(resolve => { confirmSteer = resolve; });
    return { kind: 'control', accepted: !rejectSteer && !unavailableSteer, message: unavailableSteer
      ? 'This turn cannot accept a correction now. Queue a new message instead.' : rejectSteer ? 'Fixture steering rejected' : undefined };
  }
  if (request.kind === 'queue-control') {
    queueActions.push(request.action);
    const run = queuedRuns.find(run => run.requestId === request.targetId);
    if (request.action === 'pause' || request.action === 'resume') {
      for (const pending of queuedRuns.filter(item => !item.terminated)) {
        const state = pending.frames.at(-1)?.state ?? 'queued';
        const frame = { requestId: pending.requestId, seq: pending.frames.length + 1, type: 'queue_state', state, paused: request.action === 'pause' };
        pending.frames.push(frame); receive({ type: 'frame', frame });
      }
      return { kind: 'control', accepted: true };
    }
    if (request.action === 'draft') return { kind: 'control', accepted: true, queuedDraft: { text: run.prompt, images: queuedImages } };
    if (request.action === 'steer') {
      const active = queuedRuns.find(item => item.requestId === request.activeId);
      assert.ok(active && !active.terminated);
      active.steering = [...(active.steering ?? []), { id: run.requestId, prompt: run.prompt }];
      run.terminated = true;
      const frame = { requestId: run.requestId, seq: run.frames.length + 1, type: 'cancelled', queueAction: 'steer' };
      run.frames.push(frame); receive({ type: 'frame', frame });
      return { kind: 'control', accepted: true };
    }
    await new Promise(resolve => { finishWithdrawal = resolve; });
    if (rejectWithdrawal) return { kind: 'control', accepted: false, message: 'Fixture withdrawal rejected' };
    run.terminated = true;
    const frame = { requestId: run.requestId, seq: run.frames.length + 1, type: 'cancelled', queueAction: 'cancel' };
    run.frames.push(frame); receive({ type: 'frame', frame });
    return { kind: 'control', accepted: true };
  }
  if (request.kind === 'repos') return { kind: 'repos', repos: fixtureRepos };
  if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude', codeModel: 'Fixture model' } };
  if (request.kind === 'workspaces') {
    if (request.command.action === 'delivery-status') return { kind: 'workspaces', snapshot: { workers: [],
      delivery: { requestId: request.command.requestId, state: 'missing', revision: '0' } } };
    if (request.command.action === 'save-model-settings') modelPreferences.set(request.command.provider, request.command.modelPreferences);
    if (['model-settings', 'save-model-settings'].includes(request.command.action))
      return { kind: 'workspaces', snapshot: { workers: [], modelPreferences: modelPreferences.get(request.command.provider) ?? null } };
    if (request.command.action === 'message-source') {
      if (rejectReplyLookup) throw new Error('Connection interrupted.');
      const source = request.command.source ?? { version: 1, conversationId: 'fixture-conversation',
        messageId: request.command.messageId.split(':')[0], requestId: request.command.messageId.split(':')[0],
        kind: request.command.messageId.endsWith(':reply') ? 'reply' : 'prompt', revision: 'a'.repeat(64) };
      return { kind: 'workspaces', snapshot: { workers: [], sourceResult: replySourceMissing
        ? { status: 'unavailable', message: 'Original message is no longer available.' }
        : { status: 'available', source, role: source.kind === 'reply' ? 'assistant' : 'user', text: 'Original saved message' } } };
    }
    if (request.command.action === 'pasted-text') {
      const original = sent.find(item => item.id === request.command.requestId) ?? savedPastes.get(request.command.requestId);
      const text = Buffer.from(original.files[request.command.fileIndex].dataBase64, 'base64').toString('utf8');
      const start = request.command.textOffset ?? 0;
      const end = Math.min(text.length, start + (request.command.textLimit ?? 2000));
      return { kind: 'workspaces', snapshot: { workers: [], pastedText: { text: text.slice(start, end), ...(end < text.length ? { nextOffset: end } : {}) } } };
    }
    if (request.command.action === 'message-image') {
      imageReads++;
      assert.equal(request.command.requestId, savedImageRequestId);
      assert.equal(request.command.imageIndex, 0);
      return { kind: 'workspaces', snapshot: { workers: [], messageImage: `data:${historyImage.mediaType};base64,${historyImage.dataBase64}` } };
    }
    if (request.command.action === 'history') {
      historyReads++;
      if (hold) await new Promise(resolve => { release = resolve; });
      if (findOnly && request.command.before) return { kind: 'workspaces', snapshot: {
        workers: [], checkout: { revision: '0' }, runs: findRuns(true),
      } };
      return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
        { requestId: '01900000-0000-7000-8000-000000000001', prompt: findOnly
          ? 'Earlier message about the design options and first-test-point at the top of the transcript' : 'Earlier message', terminated: true,
          frames: [{ seq: 1, type: 'queue_state', state: 'running', at: 10_000 },
            { seq: 2, type: 'tool_call', phase: 'start', name: 'Shell' },
            { seq: 3, type: 'tool_call', phase: 'end', name: 'Shell' },
            { seq: 4, type: 'done', text: tableFixture, at: 70_000 },
            { seq: 5, type: 'code_result', changes: { added: 17, removed: 4 } }] },
        // Each daemon response contains fresh history objects, including updated runs.
        ...structuredClone(queuedRuns),
        ...(findOnly ? findRuns(false) : []),
        ], ...(findOnly ? { nextBefore: 'fixture-older' } : {}) } };
    }
    return { kind: 'workspaces', snapshot: { workers: [], openedCheckouts: fixtureRepos.map(repo => repo.id),
      ...(request.command.action === 'list' && showOrchestrator !== undefined && {
        scope: { repoIds: ['fixture/repo'], revision: 0 },
        orchestration: showOrchestrator ? [{ repoId: 'fixture/repo', mode: 'orchestrator' }] : [],
      }),
    } };
  }
  throw Error(`Unexpected fixture request: ${request.kind}`);
} };
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
}, undefined, { retryMs: 1250, store: traceSample ? new FileDeliveryStore(profile, {
  available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString(),
}) : undefined });
// These fixtures exercise an existing account; onboarding has its own acceptance check.
const bridge = `localStorage.setItem('desktop-onboarding:fixture', 'done'); const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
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
      const result = inlinePeople && ['chatMe', 'personProfile'].includes(method) ? fixtureBridge(method, input) : method === 'connection' ? connection.view : method === 'openExternal'
        ? (openedLinks.push(input.url), null) : await workbench.call(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result ?? null)); return;
    }
    if (inlinePeople && request.url.startsWith('/fixture-avatar/')) {
      const name = request.url.slice('/fixture-avatar/'.length);
      response.setHeader('Content-Type', 'image/svg+xml'); response.end(avatar(name === 'dev.svg' ? '#3d6b5a' : '#6b4f3d', name[0].toUpperCase())); return;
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
let child, socket, captureFailure;
const pending = new Map(); let next = 0;
const rendererTrace = [];
const until = async (check, tries = 200) => { for (let n = 0; n < tries; n++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 25)); } throw Error('Fixture timed out'); };
try {
  fixture: {
  workbench.reconcile(); await workbench.refresh();
  // Keep keyboard scrolls deterministic when Chrome changes the viewport between zoom checks.
  child = spawn(chrome, ['--headless=new', '--disable-smooth-scrolling', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => { console.error(error); });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); }
    if (traceSample && result.method === 'Runtime.consoleAPICalled') {
      const line = result.params.args[0]?.value;
      if (typeof line === 'string' && line.startsWith(CODE_TURN_TRACE_PREFIX)) rendererTrace.push(line);
    }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  captureFailure = async () => {
    console.error('Composer state:', await evaluate(`JSON.stringify({ focus: document.activeElement?.outerHTML.slice(0, 500), composer: document.querySelector('.composer-input')?.outerHTML.slice(0, 7000), notices: [...document.querySelectorAll('[role="alert"], .composer-footnote')].map(e => e.textContent) })`));
    await writeFile(path.join(output, 'failure.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  if (traceSample) await call('Runtime.enable');
  await call('Page.navigate', { url: origin });
  await until(() => evaluate(`Boolean(document.querySelector('.composer-editor'))`));
  await until(() => evaluate(`!!document.querySelector('.message-change-stat')`));
  const replaceDraft = async text => {
    await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
    await call('Input.insertText', { text });
  };
  if (traceSample) {
    connection.view.presence.runtime = { protocol: 1, features: ['code', 'durable-delivery'],
      permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' }, providers: {
        claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
      } };
    workbench.reconcile();
    holdAcceptance = true;
    await replaceDraft('Trace an isolated composer send');
    await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
    await evaluate(`document.querySelector('.send-button').click()`);
    await until(() => confirmSend && rendererTrace.some(line => line.includes('"stage":"submit"')));
    confirmSend();
    await until(() => rendererTrace.some(line => line.includes('"stage":"transcript_frame"')));
    assert.equal(sent.length, 1);
    const records = rendererTrace.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)));
    assert.ok(records.every(record => record.requestId === sent[0].id));
    assert.deepEqual(records.map(record => record.stage), ['submit', 'transcript_committed', 'transcript_frame']);
    for (const line of rendererTrace) console.log(line);
    break fixture;
  }
  if (process.argv.includes('--turn-order-only')) {
    await call('Emulation.setDeviceMetricsOverride', { width: 920, height: 760, deviceScaleFactor: 1, mobile: false });
    const clock = Number.parseInt('019000000000', 16);
    const activeId = '01900000-0000-7000-8000-000000000041';
    const incomingId = '01900000-0000-7000-8000-000000000042';
    const reportId = '01900000-0010-7000-8000-000000000043';
    const attachment = { id: '01900000-0000-7000-8000-000000000044', name: 'Archive evidence.txt',
      mediaType: 'text/plain', size: 3, sha256: 'a'.repeat(64), origin: 'upload' };
    const active = { requestId: activeId, prompt: 'Review the latest changes.', terminated: false, frames: [
      { seq: 1, type: 'queue_state', state: 'running', at: clock + 2 },
      { seq: 2, type: 'delta', text: 'I’ll start with the existing behavior.' },
    ] };
    const incoming = { requestId: incomingId, prompt: 'Please include the archive state.', terminated: false,
      frames: [{ seq: 1, type: 'accepted', attachments: [attachment], at: clock + 4 },
        { seq: 2, type: 'queue_state', state: 'queued', at: clock + 4 }] };
    const report = { requestId: reportId, prompt: '', terminated: true, linkedCompletion: { handoffId: incomingId },
      frames: [{ seq: 1, type: 'done', text: 'Fixture worker · Reply received\n\nThe sidebar fixture passed.' }] };
    queuedRuns = [active, incoming, report];
    await workbench.refresh();
    const ids = () => evaluate(`[...document.querySelectorAll('[data-message-id]')].map(node => node.dataset.messageId)
      .filter(id => ${JSON.stringify([activeId, incomingId, reportId])}.some(prefix => id.startsWith(prefix)))`);
    await until(() => evaluate(`!!document.querySelector('.queue-message')`));
    assert.deepEqual(await ids(), [`${activeId}:user`, `${activeId}:reply`, `${reportId}:handoff-completion`]);

    hold = true;
    const stale = workbench.refresh();
    await until(() => !!release);
    const steer = { requestId: incomingId, seq: 3, type: 'cancelled', queueAction: 'steer', at: clock + 32 };
    const delta = { requestId: activeId, seq: 3, type: 'delta', text: 'I’ll verify the archive state too.', at: clock + 33 };
    receive({ type: 'frame', frame: steer });
    receive({ type: 'frame', frame: delta });
    hold = false;
    release(); await stale;
    const steered = { ...active, steering: [{ id: incomingId, prompt: incoming.prompt, attachments: [attachment], afterSeq: 2 }], frames: [...active.frames, delta] };
    queuedRuns = [steered, { ...incoming, frames: [...incoming.frames, steer], terminated: true }, report];
    await workbench.refresh();
    const ordered = [`${activeId}:user`, `${activeId}:before:${incomingId}`, `${reportId}:handoff-completion`, `${incomingId}:user`, `${activeId}:reply`];
    await until(async () => (await ids()).length === ordered.length);
    assert.deepEqual(await ids(), ordered, 'the correction and continuing reply follow the earlier linked report');
    assert.equal(await evaluate(`!!document.querySelector('.queue-message')`), false);
    const done = { requestId: activeId, seq: 4, type: 'done', text: 'The archive state is verified.', at: clock + 40 };
    queuedRuns[0] = { ...steered, frames: [...steered.frames, done], terminated: true };
    receive({ type: 'frame', frame: done });
    connection.view.presence.daemonConnected = false; workbench.reconcile();
    await until(() => !workbench.snapshot.workReady);
    connection.view.presence.daemonConnected = true; workbench.reconcile();
    await workbench.refresh();
    await until(() => evaluate(`document.querySelector('[data-message-id="${activeId}:reply"]')?.textContent.includes('The archive state is verified.')`));
    assert.deepEqual(await ids(), ordered, 'reconnect keeps each message ID and its position exactly once');
    const workspace = workbench.snapshot.workspaces[0];
    const correction = workspace.messages.find(message => message.id === `${incomingId}:user`);
    assert.equal(correction?.attachmentRequestId, incomingId);
    assert.equal(await evaluate(`document.querySelector('[data-message-id="${incomingId}:user"] .message-image-name')?.textContent`), attachment.name);
    connection.readLocalAttachment = async (computerId, command) => {
      assert.equal(computerId, 'fixture-computer');
      assert.equal(command.attachmentId, attachment.id);
      if (command.requestId !== incomingId) throw Error('This attachment is not part of that conversation.');
      return { attachment, offset: 0, base64: 'YWJj', eof: true };
    };
    const read = requestId => workbench.call('readChatAttachment', { workspaceId: workspace.id,
      command: { requestId, attachmentId: attachment.id, offset: 0, length: 3 } });
    assert.equal((await read(correction.attachmentRequestId)).base64, 'YWJj');
    await assert.rejects(read(activeId), /not part of that conversation/);
    await assert.rejects(read(attachment.id), /original conversation/);
    await evaluate(`document.querySelector('[data-message-id="${incomingId}:user"]').scrollIntoView({ block: 'center' })`);
    await writeFile(path.join(output, 'desktop-turn-order.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
    console.log('PASS: queued steering stays below the linked report through late history, stream, completion and reconnect, with the file readable only under its queued request.');
    break fixture;
  }
  if (inlinePeople) {
    await call('Emulation.setDeviceMetricsOverride', { width: 920, height: 900, deviceScaleFactor: 2, mobile: false });
    const clock = Number.parseInt('019000000000', 16);
    const run = (n, extra, at) => ({ requestId: `01900000-0000-7000-8000-0000000001${n}`, terminated: true,
      frames: [{ seq: 1, type: 'queue_state', state: 'running', at: clock + at }, { seq: 2, type: 'done', text: 'Done.', at: clock + at + 1 }], ...extra });
    const id = n => `01900000-0000-7000-8000-0000000001${n}`;
    const handoff = (n, owner, message, at, more = {}) => run(n, { prompt: message, agentHandoff: { sender: 'Fixture worker', message, owner, ...more } }, at);
    const longText = 'Arjun asked me to keep the long preview readable. ' + Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of the long handoff keeps going so the preview has to clamp.`).join('\n');
    queuedRuns = [
      handoff('11', people.arjun, 'Arjun asked me to check the image viewer.\n\nThe original now loads when you open a preview. I agree with Arjun Mehta’s suggestion to show loading beside the filename, and Arjun wants `Arjun` kept in code and [Arjun’s notes](https://example.test/arjun) kept as a link. Arjun also mentioned LUCI-12.', 10),
      handoff('12', people.priya, 'Thanks for the review. Priya wants the queue kept as it is, and Priya will check it tomorrow.', 20),
      handoff('13', people.kavya, 'Kavya asked for a narrow-window check before the review.', 30),
      handoff('14', people.samLee, 'Sam asked me to rerun the sidebar check.', 40, { kind: 'team-request', approvedBy: people.samOrtiz }),
      run('15', { prompt: 'Arjun said the badge looks fine. Dev agrees.' }, 50),
      { requestId: id('16'), prompt: '', terminated: true, linkedCompletion: { handoffId: id('19') },
        frames: [{ seq: 1, type: 'done', at: clock + 60, text: 'Orchestrator 1 · Reply received\n\nI agree with Dev that the quiet badge reads better. Dev also asked for the plain heading.' }] },
      handoff('17', people.arjun, longText, 70),
      handoff('18', people.arjun, 'Thanks for the review. Arjun wants the badge quiet, and Arjun will check it tomorrow.', 80),
      handoff('19', people.arjun, '    Arjun asked me to check this indented line.\n\n```\nArjun\n```\n\nDone with `Arjun` and [Arjun](https://example.test/arjun).', 120),
      handoff('20', people.arjun, 'Arjun Patel asked about the viewer, and I agree with Arjun’s note.', 100),
      handoff('21', people.arjun, 'Arjun asked for the narrow layout and Dev approved sharing it with the team.', 110, { kind: 'team-request', approvedBy: people.dev }),
    ];
    await workbench.refresh();
    const message = n => `document.querySelector('[data-message-id="${id(n)}:user"]')`;
    const report = `document.querySelector('[data-message-id="${id('16')}:handoff-completion"]')`;
    await until(() => evaluate(`!!${message('19')} && !!${message('21')} && !!${report}`));
    await until(() => evaluate(`!!${report}.querySelector('.person-mention img')?.complete || ${inlineBefore}`));
    const shot = async name => writeFile(path.join(output, name), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
    const center = async selector => evaluate(`(() => { const r = ${selector}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const click = async selector => { await evaluate(`${selector}.scrollIntoView({ block: 'center' })`); const { x, y } = await center(selector);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };
    const key = async (key, code, keyCode, text) => {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode }); };
    await evaluate(`${message('11')}.scrollIntoView({ block: 'start' }); document.querySelector('.messages').scrollTop -= 20`);
    await shot(`desktop-inline-people${inlineBefore ? '-before' : ''}.png`);
    await evaluate(`${report}.scrollIntoView({ block: 'center' })`);
    await shot(`desktop-inline-people-reply${inlineBefore ? '-before' : ''}.png`);
    await call('Emulation.setDeviceMetricsOverride', { width: 520, height: 760, deviceScaleFactor: 2, mobile: false });
    await evaluate(`${message('11')}.scrollIntoView({ block: 'start' }); document.querySelector('.messages').scrollTop -= 20`);
    await shot(`desktop-inline-people-narrow${inlineBefore ? '-before' : ''}.png`);
    if (inlineBefore) { console.log('Captured the before state.'); break fixture; }

    // Narrow: the photo and the name stay together on one line.
    const together = await evaluate(`(() => { const button = ${message('11')}.querySelector('.person-mention');
      const img = button.querySelector('img').getBoundingClientRect(); const text = document.createRange(); text.selectNodeContents(button.lastChild);
      const rects = [...text.getClientRects()]; const mid = r => r.top + r.height / 2;
      return { lines: button.getClientRects().length, aligned: rects.every(r => Math.abs(mid(r) - mid(img)) < 4), wrapped: ${message('11')}.querySelectorAll('p')[1].getClientRects().length };
    })()`);
    assert.deepEqual({ lines: together.lines, aligned: together.aligned }, { lines: 1, aligned: true });
    await call('Emulation.setDeviceMetricsOverride', { width: 920, height: 900, deviceScaleFactor: 2, mobile: false });
    await evaluate(`${message('11')}.scrollIntoView({ block: 'center' })`);

    // An ordinary handoff has no person row; the agent, worktree and time stay.
    const first = await evaluate(`(() => { const m = ${message('11')}; const buttons = [...m.querySelectorAll('.person-mention')];
      const paragraphs = m.querySelectorAll('p'); const rest = m.querySelector('.person-mention-rest');
      return { header: !!m.querySelector('.agent-handoff-label .person-button'), origin: m.querySelector('.agent-handoff-origin').textContent.includes('Agent · Fixture worker'),
        time: !!m.querySelector('.agent-message-time'), label: m.getAttribute('aria-label'),
        count: buttons.length, name: buttons[0]?.textContent, aria: buttons[0]?.getAttribute('aria-label'), photo: !!buttons[0]?.querySelector('img[alt=""]'),
        inParagraph: buttons[0]?.parentElement === paragraphs[0], laterPlain: paragraphs[1].querySelectorAll('button').length,
        restText: rest?.textContent, restSize: rest && getComputedStyle(rest).fontSize,
        code: m.querySelector('p code')?.textContent, link: m.querySelector('p a')?.textContent, linkButtons: m.querySelectorAll('a button').length,
        task: m.querySelector('.task-reference')?.textContent, initials: m.querySelectorAll('.messages .person-avatar, p .person-avatar').length };
    })()`);
    assert.deepEqual(first, { header: false, origin: true, time: true, label: 'Arjun Mehta’s agent · Fixture worker', count: 1, name: 'Arjun',
      aria: 'View Arjun Mehta’s profile', photo: true, inParagraph: true, laterPlain: 0, restText: ' Mehta', restSize: '0px',
      code: 'Arjun', link: 'Arjun’s notes', linkButtons: 0, task: 'LUCI-12', initials: 0 });

    // The photo fits the existing line, and hover or focus does not move the text.
    const metrics = `(() => { const p = ${message('11')}.querySelector('p'); const b = p.querySelector('.person-mention'); const img = b.querySelector('img').getBoundingClientRect();
      const r = p.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(p);
      return { height: r.height, line: parseFloat(getComputedStyle(p).lineHeight), inside: img.top >= r.top && img.bottom <= r.bottom,
        text: [...range.getClientRects()].map(x => [x.left, x.top, x.width].map(v => Math.round(v * 10) / 10).join()).join('|') }; })()`;
    const rest = await evaluate(metrics);
    assert.equal(rest.height, rest.line, 'a one-line paragraph keeps the paragraph line height');
    assert.ok(rest.inside);
    const { x, y } = await center(`${message('11')}.querySelector('.person-mention')`);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    assert.equal((await evaluate(metrics)).text, rest.text, 'hover keeps the text in place');
    await evaluate(`${message('11')}.querySelector('.person-mention').focus()`);
    assert.equal((await evaluate(metrics)).text, rest.text, 'focus keeps the text in place');

    // Copy keeps the original words, including the hidden surname.
    assert.equal(await evaluate(`(() => { const s = getSelection(); s.selectAllChildren(${message('11')}.querySelectorAll('p')[1]); const text = s.toString(); s.removeAllRanges(); return text; })()`),
      'The original now loads when you open a preview. I agree with Arjun Mehta’s suggestion to show loading beside the filename, and Arjun wants Arjun kept in code and Arjun’s notes kept as a link. Arjun also mentioned LUCI-12.');
    assert.equal(await evaluate(`(() => { const s = getSelection(); s.selectAllChildren(${message('11')}.querySelector('p')); const text = s.toString(); s.removeAllRanges(); return text; })()`),
      'Arjun asked me to check the image viewer.');

    // Mouse opens the existing profile, outside the paragraph; Escape returns focus to the mention.
    const dialog = `document.querySelector('dialog.person-profile[open]')`;
    await click(`${message('11')}.querySelector('.person-mention img')`);
    await until(() => evaluate(`${dialog}?.querySelector('.person-bio')?.textContent === 'Designs the image viewer.'`));
    assert.deepEqual(await evaluate(`({ parent: ${dialog}.parentElement === document.body, name: ${dialog}.querySelector('h3').textContent,
      handle: ${dialog}.querySelector('.person-profile-heading p').textContent, photo: !!${dialog}.querySelector('.person-avatar.large img') })`),
      { parent: true, name: 'Arjun Mehta', handle: '@arjun', photo: true });
    assert.deepEqual(profileRequests.at(-1), { id: people.arjun.id, handle: 'arjun' });
    await shot('desktop-inline-people-profile.png');
    await key('Escape', 'Escape', 27);
    await until(() => evaluate(`!${dialog}`));
    assert.equal(await evaluate(`document.activeElement === ${message('11')}.querySelector('.person-mention')`), true);
    // Keyboard opens it too.
    await key('Enter', 'Enter', 13, '\r');
    await until(() => evaluate(`!!${dialog}`));
    await key('Escape', 'Escape', 27);
    await until(() => evaluate(`!${dialog}`));
    assert.equal(await evaluate(`document.activeElement === ${message('11')}.querySelector('.person-mention')`), true);

    // No photo: the first name alone, still opening the saved identity without a lookup.
    const requests = profileRequests.length;
    assert.deepEqual(await evaluate(`(() => { const m = ${message('12')}; const b = [...m.querySelectorAll('.person-mention')];
      return { header: m.querySelector('.agent-handoff-label .person-button')?.textContent ?? null, count: b.length, name: b[0]?.textContent, photo: !!b[0]?.querySelector('img'),
        width: b[0] && Math.round(b[0].getBoundingClientRect().width) <= Math.round((() => { const r = document.createRange(); r.selectNodeContents(b[0]); return r.getBoundingClientRect().width; })()) }; })()`),
      { header: null, count: 1, name: 'Priya', photo: false, width: true });
    await click(`${message('12')}.querySelector('.person-mention')`);
    await until(() => evaluate(`${dialog}?.textContent.includes('No public handle yet.')`));
    assert.equal(profileRequests.length, requests);
    await key('Escape', 'Escape', 27);
    await until(() => evaluate(`!${dialog}`));

    // A photo that fails leaves the name alone, with no person row above the message.
    await until(() => evaluate(`!${message('13')}.querySelector('.person-mention img')`));
    assert.deepEqual(await evaluate(`({ header: !!${message('13')}.querySelector('.agent-handoff-label .person-button'), name: ${message('13')}.querySelector('.person-mention')?.textContent })`),
      { header: false, name: 'Kavya' });

    // Two participants named Sam are ambiguous, and a person's own prompt is not scanned.
    assert.deepEqual(await evaluate(`({ sam: ${message('14')}.querySelectorAll('.person-mention').length, header: ${message('14')}.querySelector('.agent-handoff-label .person-button')?.textContent,
      prompt: ${message('15')}.querySelectorAll('.person-mention').length })`), { sam: 0, header: 'SLSam Lee', prompt: 0 });

    // A linked reply keeps its attribution and names the account that sent the original message.
    assert.deepEqual(await evaluate(`(() => { const m = ${report}; const b = [...m.querySelectorAll('.person-mention')];
      return { label: m.querySelector('.agent-handoff-label').textContent.startsWith('Orchestrator 1 · Reply received'), count: b.length, name: b[0]?.textContent,
        photo: !!b[0]?.querySelector('img'), aria: b[0]?.getAttribute('aria-label') }; })()`),
      { label: true, count: 1, name: 'Dev', photo: true, aria: 'View Dev Malhotra’s profile' });
    await evaluate(`${report}.scrollIntoView({ block: 'center' })`);
    await click(`${report}.querySelector('.person-mention')`);
    await until(() => evaluate(`${dialog}?.querySelector('[role="alert"]')?.textContent.includes('This handle now belongs to someone else.')`));
    assert.equal(await evaluate(`${dialog}.querySelector('h3').textContent`), 'Dev Malhotra');
    await click(`${dialog}.querySelector('[aria-label="Close dialog"]')`);
    await until(() => evaluate(`!${dialog}`));
    assert.equal(await evaluate(`document.activeElement === ${report}.querySelector('.person-mention')`), true);

    // Ordinary agent handoffs carry agent metadata only; a person named in the prose gets the one
    // photo there. A team request keeps its owner above the message and names only the approver inline.
    const identity = n => evaluate(`(() => { const m = ${message(n)}; const header = m.querySelector('.agent-handoff-label .person-button');
      return { header: header?.textContent ?? null, headerPhoto: !!header?.querySelector('.person-avatar img'), origin: m.querySelector('.agent-handoff-origin').textContent.replace(/ · \\d+ days ago$/, ''),
        mentions: [...m.querySelectorAll('.person-mention')].map(b => b.textContent), photos: m.querySelectorAll('img[src*="fixture-avatar/arjun"]').length }; })()`);
    const agent = 'Agent · Fixture worker';
    // Opening mention.
    assert.deepEqual(await identity('11'), { header: null, headerPhoto: false, origin: agent, mentions: ['Arjun'], photos: 1 });
    // A later mention.
    assert.deepEqual(await identity('18'), { header: null, headerPhoto: false, origin: agent, mentions: ['Arjun'], photos: 1 });
    // The owner named only in an indented block, a fenced block, inline code and a link: no mention, no person row.
    assert.deepEqual(await identity('19'), { header: null, headerPhoto: false, origin: agent, mentions: [], photos: 0 });
    // "Arjun Patel" is someone else and stays literal; the later "Arjun’s" is the owner.
    assert.deepEqual(await identity('20'), { header: null, headerPhoto: false, origin: agent, mentions: ['Arjun'], photos: 1 });
    assert.equal(await evaluate(`${message('20')}.querySelector('p').textContent`), 'Arjun Patel asked about the viewer, and I agree with Arjun’s note.');
    // Team request: the owner keeps the person row with their photo, the approver is named inline.
    assert.deepEqual(await identity('21'), { header: 'Arjun Mehta', headerPhoto: true, origin: 'Approved by Dev Malhotra', mentions: ['Dev'], photos: 1 });
    assert.deepEqual(await identity('14'), { header: 'SLSam Lee', headerPhoto: false, origin: 'Approved by Sam Ortiz', mentions: [], photos: 0 });

    // A collapsed long handoff renders its plain preview; expanding shows the mention.
    assert.deepEqual(await evaluate(`(() => { const m = ${message('17')}; const preview = m.querySelector('.message-preview:not(.message-measure)');
      return { collapsed: !!preview, mentions: m.querySelectorAll('.person-mention').length, startsWith: preview?.textContent.startsWith('Arjun asked me') }; })()`),
      { collapsed: true, mentions: 0, startsWith: true });
    assert.deepEqual(await identity('17'), { header: null, headerPhoto: false, origin: agent, mentions: [], photos: 0 });
    await evaluate(`${message('17')}.querySelector('.message-expand').click()`);
    await until(() => evaluate(`${message('17')}.querySelectorAll('p .person-mention').length === 1`));
    assert.deepEqual(await identity('17'), { header: null, headerPhoto: false, origin: agent, mentions: ['Arjun'], photos: 1 });
    await evaluate(`${message('17')}.querySelector('.message-expand').click()`);
    await until(() => evaluate(`!${message('17')}.querySelector('.person-mention')`));
    await evaluate(`${message('18')}.scrollIntoView({ block: 'start' }); document.querySelector('.messages').scrollTop -= 20`);
    await shot('desktop-inline-people-header.png');
    console.log('PASS: ordinary agent cards show agent metadata only, each person\'s photo appears once per message and opens their profile by mouse and keyboard, team requests keep their owner, and ambiguous names, other surnames, prompts, links and code stay plain.');
    break fixture;
  }
  if (process.argv.includes('--prompt-whitespace-only')) {
    await call('Emulation.setDeviceMetricsOverride', { width: 680, height: 720, deviceScaleFactor: 1, mobile: false });
    const first = '    some desktop prompts are displayed as a code block whenever the first paragraph starts with spaces';
    const prompt = first + '\n\nPlease check [the fixture](https://example.test/) and keep `inline code`.\n\n    make build test clean\n\n- Keep this list.';
    const id = '01900000-0000-7000-8000-000000000071';
    const agentId = '01900000-0000-7000-8000-000000000072';
    const normalId = '01900000-0000-7000-8000-000000000073';
    queuedRuns.push(
      { requestId: id, prompt, fileNames: ['Reference screenshot.png', 'Example notes.pdf'],
        terminated: true, frames: [{ seq: 1, type: 'done', text: first }] },
      { requestId: agentId, prompt: 'Canonical fixture handoff', agentHandoff: { sender: 'Fixture worker', message: first },
        terminated: true, frames: [{ seq: 1, type: 'done', text: 'Agent turn complete.' }] },
      { requestId: normalId, prompt: 'Normal human prompt.\n\n```js\nconst answer = 42;\n```',
        terminated: true, frames: [{ seq: 1, type: 'done', text: 'Normal assistant reply.' }] },
    );
    await workbench.refresh();
    const message = `document.querySelector('[data-message-id="${id}:user"]')`;
    await until(() => evaluate(`!!${message}`));
    const rendered = await evaluate(`(() => {
      const body = ${message};
      const paragraph = body.querySelector('p');
      const selection = window.getSelection();
      let selected = null;
      let wraps = false;
      if (paragraph) {
        selection.selectAllChildren(paragraph);
        selected = selection.toString();
        selection.removeAllRanges();
        const text = document.createRange();
        text.selectNodeContents(paragraph.lastChild);
        wraps = text.getClientRects().length > 1;
      }
      return { first: paragraph?.textContent, selected, wraps,
        preview: body.querySelector('[data-preview-text]').dataset.previewText,
        files: [...body.querySelectorAll('.message-image-name')].map(file => file.textContent),
        code: [...body.querySelectorAll('pre code')].map(code => code.textContent.trimEnd()),
        inline: body.querySelector('p code')?.textContent, link: body.querySelector('a')?.textContent,
        list: body.querySelector('li')?.textContent };
    })()`);
    assert.deepEqual(rendered, { first, selected: first, wraps: true, preview: prompt, files: ['Reference screenshot.png', 'Example notes.pdf'],
      code: ['make build test clean'], inline: 'inline code', link: 'the fixture', list: 'Keep this list.' });
    for (const messageId of [`${id}:reply`, `${agentId}:user`]) {
      assert.equal(await evaluate(`document.querySelector('[data-message-id="${messageId}"] pre code').textContent.trimEnd()`), first.trimStart());
    }
    assert.equal(await evaluate(`document.querySelector('[data-message-id="${normalId}:user"] p').textContent`), 'Normal human prompt.');
    assert.match(await evaluate(`document.querySelector('[data-message-id="${normalId}:user"] pre code').textContent`), /const\s+answer\s*=\s*42/);
    assert.equal(await evaluate(`document.querySelector('[data-message-id="${normalId}:reply"] p').textContent`), 'Normal assistant reply.');
    assert.equal(workbench.snapshot.workspaces[0].messages.find(item => item.id === `${id}:user`).text, prompt);
    await evaluate(`${message}.scrollIntoView({ block: 'center' })`);
    await writeFile(path.join(output, 'desktop-prompt-whitespace.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));

    const draft = '    Some messages are turning out like this';
    await replaceDraft(draft);
    await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
    await evaluate(`document.querySelector('.send-button').click()`);
    await until(() => sent.length === 1);
    assert.equal(sent[0].prompt, draft);
    await until(() => evaluate(`!!document.querySelector('[data-message-id="${sent[0].id}:user"] p')`));
    console.log('PASS: saved and new human prompts render accidental indentation as prose, retain selectable and submitted text, and preserve code and attachments.');
    break fixture;
  }
  if (process.argv.includes('--prompt-bubble-only')) {
    const ids = { short: '01900000-0000-7000-8000-000000000081', wrapped: '01900000-0000-7000-8000-000000000082',
      image: '01900000-0000-7000-8000-000000000083', file: '01900000-0000-7000-8000-000000000084',
      handoff: '01900000-0000-7000-8000-000000000085' };
    const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jHXsAAAAASUVORK5CYII=';
    queuedRuns = [
      { requestId: ids.short, prompt: 'Can you check the sidebar spacing?', terminated: true,
        frames: [{ seq: 1, type: 'done', text: 'The sidebar spacing matches the design reference.' }] },
      { requestId: ids.wrapped, prompt: 'When the orchestrator reuses a worker for a different task, rename it after the worker’s first successful reply on the new task, keep any name set by hand, and use Activity history only to tell a new assignment from a follow-up.',
        terminated: true, frames: [{ seq: 1, type: 'done', text: 'I’ll rename it once per assignment.' }] },
      { requestId: ids.image, prompt: 'Please look at the attached images.', imageOnly: true,
        images: [{ mediaType: 'image/png', dataBase64: pixel, name: 'Screenshot 2026-12-23 at 7.25.37 PM.png' }],
        terminated: true, frames: [{ seq: 1, type: 'done', text: 'The screenshot shows the current bubble.' }] },
      { requestId: ids.file, prompt: 'Please look at the attached files.', imageOnly: true, terminated: true, frames: [
        { seq: 1, type: 'accepted', attachments: [{ id: '01900000-0000-7000-8000-000000000086', name: 'Release notes.pdf',
          mediaType: 'application/pdf', size: 3, sha256: 'a'.repeat(64), origin: 'upload' }] },
        { seq: 2, type: 'done', text: 'The release notes are attached.' }] },
      { requestId: ids.handoff, prompt: 'Fixture handoff', agentHandoff: { sender: 'Fixture worker', message: 'The sidebar fixture passed.' },
        terminated: true, frames: [{ seq: 1, type: 'done', text: 'Handoff reviewed.' }] },
    ];
    await workbench.refresh();
    const users = [ids.short, ids.wrapped, ids.image, ids.file].map(id => `${id}:user`);
    await until(() => evaluate(`${JSON.stringify([...users, `${ids.handoff}:user`])}.every(id => document.querySelector('[data-message-id="' + id + '"]'))`));
    const styles = () => evaluate(`(() => {
      const read = id => { const node = document.querySelector('[data-message-id="' + id + '"]'), style = getComputedStyle(node);
        return { background: style.backgroundColor, border: style.borderTopColor, width: style.borderTopWidth, radius: style.borderTopLeftRadius,
          padding: style.paddingTop + ' ' + style.paddingLeft, shadow: style.boxShadow, blur: style.backdropFilter }; };
      const text = document.querySelector('[data-message-id="${ids.wrapped}:user"] p'), range = document.createRange();
      range.selectNodeContents(text);
      return { users: ${JSON.stringify(users)}.map(read), handoff: read('${ids.handoff}:user'),
        assistant: getComputedStyle(document.querySelector('[data-message-id="${ids.short}:reply"]')).backgroundColor,
        image: document.querySelector('[data-message-id="${ids.image}:user"]:not(:has(p)) .message-image-name')?.textContent,
        file: document.querySelector('[data-message-id="${ids.file}:user"]:not(:has(p)) .message-image-name')?.textContent,
        lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size };
    })()`);
    const bubble = (background, border) => ({ background, border, width: '1px', radius: '12px', padding: '12px 18px', shadow: 'none', blur: 'none' });
    const capture = async name => {
      await evaluate(`document.querySelector('[data-message-id="${ids.short}:user"]').scrollIntoView({ block: 'start' })`);
      await writeFile(path.join(output, `prompt-bubble-${name}.png`), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
      await evaluate(`document.querySelector('[data-message-id="${ids.handoff}:user"]').scrollIntoView({ block: 'center' })`);
      await writeFile(path.join(output, `prompt-bubble-${name}-handoff.png`), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
    };
    for (const [name, width] of [['normal', 1100], ['narrow', 560]]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 2, mobile: false });
      const seen = await styles();
      for (const user of seen.users) assert.deepEqual(user, bubble('rgb(30, 30, 30)', 'rgb(51, 51, 51)'), `${name} prompt bubble`);
      assert.deepEqual(seen.handoff, bubble('rgb(30, 30, 30)', 'rgb(199, 163, 62)'), 'the handoff shares the fill and keeps its gold rim');
      assert.equal(seen.assistant, 'rgba(0, 0, 0, 0)', 'replies stay unboxed');
      assert.equal(seen.image, 'Screenshot 2026-12-23 at 7.25.37 PM.png', 'the image-only prompt shows only its image');
      assert.equal(seen.file, 'Release notes.pdf');
      assert.ok(seen.lines > 1, `${name} long prompt wraps inside the bubble`);
      await capture(name);
    }
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
    const contrast = await styles();
    for (const user of contrast.users) assert.deepEqual(user, bubble('rgb(37, 37, 37)', 'rgb(119, 119, 119)'), 'increased contrast prompt bubble');
    assert.deepEqual(contrast.handoff, bubble('rgb(37, 37, 37)', 'rgb(199, 163, 62)'));
    await capture('contrast');
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'no-preference' }] });
    console.log('PASS: prompt bubbles, including wrapped, image-only and file-only prompts, use the neutral fill and rim, handoffs share the fill with a gold rim, increased contrast keeps its stronger surface, and replies stay unboxed.');
    break fixture;
  }
  if (findOnly) {
    await checkConversationFind({ call, evaluate, until, output, workbench, replaceDraft, historyReads: () => historyReads,
      startStream: async () => {
        holdStartup = true;
        await workbench.call('send', { workspaceId: workbench.snapshot.activeId, text: 'Live lookup fixture' });
        const requestId = sent.at(-1).id;
        let seq = 3;
        const stream = (type, text) => receive({ type: 'frame', frame: { requestId, seq: seq++, type, text, ...(type === 'queue_state' && { state: 'running' }) } });
        stream('queue_state');
        return text => stream('delta', text);
      },
    });
    break fixture;
  }
  const checkStopControl = async () => {
    showOrchestrator = true;
    await workbench.refresh();
    await replaceDraft('Keep this follow-up draft.');
    const captureComposerActions = async active => {
      for (const [width, height, scale] of [[1280, 900, 1], [620, 461, 1.3]]) {
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
        if (scale > 1) {
          await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click()`);
          await until(() => evaluate(`!!document.querySelector('.sidebar')`));
        }
        assert.equal(await evaluate(`(() => {
          const mode = document.querySelector('.composer-orchestration-label');
          const stop = document.querySelector('[aria-label="Stop agent"]');
          const send = document.querySelector('.send-button');
          const visible = control => {
            const rect = control.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
          };
          const ordered = (left, right) => left.getBoundingClientRect().right <= right.getBoundingClientRect().left;
          if (mode?.textContent !== 'Orchestrator' || !visible(mode) || !visible(send) || send.disabled) return false;
          return ${active} ? stop && visible(stop) && ordered(mode, stop) && ordered(stop, send) &&
            stop.nextElementSibling === send && send.getAttribute('aria-label') === 'Queue follow-up'
            : !stop && ordered(mode, send) && send.getAttribute('aria-label') === 'Send message';
        })()`), true, `composer control order at ${width}px (${active ? 'active' : 'idle'})`);
        await writeFile(path.join(output, `orchestrator-${active ? 'active' : 'idle'}-${width}.png`),
          Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
        if (scale > 1) {
          await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click()`);
          await until(() => evaluate(`!document.querySelector('.sidebar')`));
        }
      }
      await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    };
    await until(() => evaluate(`!!document.querySelector('button[aria-label="Agent mode: Orchestrator"]') && !!document.querySelector('[aria-label="Send message"]:not(:disabled)')`));
    await captureComposerActions(false);
    const stoppingId = '01900000-0000-7000-8000-000000000098';
    queuedRuns.push({ requestId: stoppingId, prompt: 'Stop this running turn', terminated: false,
      frames: [{ seq: 1, type: 'queue_state', state: 'running' }] });
    await workbench.refresh();
    await until(() => evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`));
    await captureComposerActions(true);
    await evaluate(`document.querySelector('[aria-label="Stop agent"]').focus()`);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Queue follow-up');
    await evaluate(`document.querySelector('[aria-label="Stop agent"]').click()`);
    await until(() => evaluate(`document.querySelector('[aria-label="Stopping…"]')?.disabled === true`));
    assert.equal(await evaluate(`document.querySelector('.composer-footnote').textContent.includes('Stopping…')`), true);
    await evaluate(`document.querySelector('[aria-label="Stopping…"]').click()`);
    assert.equal(stopRequests.length, 1);
    assert.equal(stopRequests[0].targetId, stoppingId);
    confirmStop();
    await until(() => evaluate(`!document.querySelector('[aria-label="Stopping…"]') && !document.querySelector('[aria-label="Stop agent"]')`));
    assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this follow-up draft.');
    queuedRuns = queuedRuns.filter(run => run.requestId !== stoppingId);
    showOrchestrator = false;
    console.log('PASS: Stop follows the Orchestrator label and precedes Send in layout and tab order, preserves the draft, and disables repeats until confirmation.');
  };
  if (process.argv.includes('--stop-only')) {
    await checkStopControl();
    break fixture;
  }
  if (process.argv.includes('--fast-mode-only')) {
    const { checkFastMode } = await import('./fast-mode-check.mjs');
    await checkFastMode({ connection, workbench, modelRequests, sent, call, evaluate, replaceDraft, until, output });
    break fixture;
  }
  if (process.argv.includes('--account-usage-only')) {
    const { checkAccountUsage } = await import('./account-usage-check.mjs');
    await checkAccountUsage({ connection, workbench, accountReads, call, evaluate, replaceDraft, until, output });
    break fixture;
  }
  if (process.argv.includes('--queue-only')) {
    const linked = ['Default models redesign with a long title for a narrow window', 'Worktree 95'].map((sender, i) => {
      const at = (Date.now() - (8 - 4 * i) * 60_000).toString(16).padStart(12, '0');
      const requestId = `${at.slice(0, 8)}-${at.slice(8)}-7000-8000-00000000000${i + 2}`;
      return { requestId, prompt: 'Private execution instructions', terminated: false,
        agentHandoff: { sender, continuationOf: requestId, message: `Another agent replied: "${sender}", request ${requestId}.` },
        frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] };
    });
    queuedRuns.push(...linked);
    await workbench.refresh();
    await until(() => evaluate(`document.querySelectorAll('.queue-message').length === 2`));
    const captureQueue = async name => {
      const clip = await evaluate(`(() => {
        const { x, y, width, height } = document.querySelector('.queue').getBoundingClientRect();
        return { x, y, width, height, scale: 1 };
      })()`);
      await writeFile(path.join(output, name + '.png'), Buffer.from((await call('Page.captureScreenshot', { clip })).data, 'base64'));
    };
    for (const width of [1040, 640]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false });
      await captureQueue('queue-linked-' + width);
      const heights = await evaluate(`[...document.querySelectorAll('.queue-message')].map(row =>
        ['.agent-handoff-label', '.queue-message-preview'].map(selector => {
          const element = row.querySelector(selector);
          return Math.round(element.offsetHeight / parseFloat(getComputedStyle(element).lineHeight));
        }))`);
      assert.deepEqual(heights, [[1, 1], [1, 1]]);
    }
    await evaluate(`document.querySelector('[aria-label="View full agent message"]').focus()`);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evaluate(`!!document.querySelector('.queued-agent-message[open]')`));
    assert.equal(await evaluate(`document.querySelector('.queued-agent-message-text').textContent`), linked[0].agentHandoff.message);
    console.log('PASS: linked continuations occupy two lines and keyboard expansion shows the full message.');
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evaluate(`!document.querySelector('.queued-agent-message[open]')`));
    connection.view.presence.runtime = { protocol: 1, features: ['code', 'durable-delivery'],
      permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' }, providers: {
        claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
      } };
    workbench.reconcile();
    connection.view.connected = false;
    workbench.reconcile();
    await replaceDraft('Please review the latest changes');
    await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
    await evaluate(`document.querySelector('.send-button').click()`);
    const remove = `document.querySelector('[aria-label="Remove saved message"]')`;
    await until(() => evaluate(`!!${remove}`));
    await until(() => evaluate(`document.querySelector('.composer-footnote').textContent === 'Queued on this device · waiting to reconnect'`));
    assert.equal(await evaluate(`document.querySelector('.queue-heading-status').textContent`), 'Up next · 3');
    assert.equal(await evaluate(`document.querySelector('.queue').textContent.includes('reconnect') || !!document.querySelector('.queue .message-delivery')`), false);
    await replaceDraft('Next draft');
    await evaluate(`${remove}.focus()`);
    await captureQueue('queue-offline');
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evaluate(`document.querySelectorAll('.queue-message').length === 2`));
    assert.equal(await evaluate(`document.querySelector('.composer-editor').dataset.draft`), 'Next draft');
    assert.equal(sent.length, 0);
    console.log('PASS: offline follow-up sits beside agent replies and keyboard removal preserves the draft.');

    let finishUpload;
    connection.uploadLocalAttachment = async (_, command) => {
      if (command.action === 'finish') await new Promise(resolve => { finishUpload = resolve; });
      return uploadedFiles.command(command);
    };
    connection.view.presence.runtime.features.push('chat-attachments', 'image-uploads', 'file-upload');
    connection.view.connected = true;
    workbench.reconcile();
    await workbench.refresh();
    await replaceDraft('Check this screenshot');
    const png = (await call('Page.captureScreenshot', { clip: { x: 10, y: 10, width: 240, height: 140, scale: 1 } })).data;
    await evaluate(`(() => {
      const clipboard = new DataTransfer();
      const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), char => char.charCodeAt(0));
      clipboard.items.add(new File([bytes], 'Screenshot.png', { type: 'image/png' }));
      document.querySelector('.composer-editor').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
    })()`);
    await until(() => finishUpload && evaluate(`!!document.querySelector('.composer-image') && !document.querySelector('.send-button').disabled`));
    await evaluate(`document.querySelector('.send-button').click()`);
    await until(() => evaluate(`!!document.querySelector('.queue-message [aria-label="1 image"]') && !document.querySelector('.composer-image')`));
    assert.equal(sent.length, 0);
    assert.equal(await evaluate(`document.querySelector('.queue-heading-status').textContent`), 'Up next · 3');
    await captureQueue('queue-uploading');
    await until(() => evaluate(`document.querySelector('.queue-heading-status').textContent === 'Sending to Mac mini… · 3'`));
    assert.equal(await evaluate(`document.querySelectorAll('.queue-message').length`), 3);
    await captureQueue('queue-uploading-delayed');
    finishUpload();
    await until(() => sent.length === 1);
    assert.equal(sent[0].prompt.trimEnd(), 'Check this screenshot');
    assert.equal(sent[0].uploadedImages.length, 1);
    assert.equal(sent[0].afterRequestId, linked[1].requestId);
    console.log('PASS: image follow-up stays visible during upload and follows the linked replies.');
    break fixture;
  }
  const eraseDraft = async () => {
    await evaluate(`window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await until(async () => (await prefixStyle()).text === '');
  };
  const prefixStyle = () => evaluate(`(() => {
    const editor = document.querySelector('.composer-editor');
    const prefix = editor.querySelector('span[style*="--composer-shell-prefix"]');
    return { text: editor.dataset.draft, prefix: prefix?.textContent ?? null,
      gap: prefix ? parseFloat(getComputedStyle(prefix).paddingInlineEnd) : 0 };
  })()`);
  await replaceDraft('!');
  await until(async () => (await prefixStyle()).prefix === '!');
  assert.ok((await prefixStyle()).gap > 0);
  await call('Input.insertText', { text: 'git status' });
  await until(async () => (await prefixStyle()).text === '!git status');
  assert.ok((await prefixStyle()).gap > 0);
  await writeFile(path.join(output, 'shell-prefix.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await call('Input.imeSetComposition', { text: 'nihon', selectionStart: 5, selectionEnd: 5 });
  await call('Input.insertText', { text: '日本' });
  await until(async () => (await prefixStyle()).text === '!git status日本');
  assert.equal((await prefixStyle()).prefix, '!');
  assert.equal(sent.length, 0);
  await eraseDraft();
  await evaluate(`(() => {
    const editor = document.querySelector('.composer-editor');
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', '! git status');
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
  })()`);
  await until(async () => (await prefixStyle()).text === '! git status');
  assert.deepEqual(await prefixStyle(), { text: '! git status', prefix: '!', gap: 0 });
  await replaceDraft('ordinary ! prompt');
  await until(async () => (await prefixStyle()).text === 'ordinary ! prompt');
  assert.equal((await prefixStyle()).prefix, null);
  await eraseDraft();
  assert.equal((await prefixStyle()).prefix, null);
  console.log('PASS: shell-prefix typing, visual gap, paste, deletion, IME composition and normal drafts.');
  if (process.argv.includes('--shell-only')) break fixture;
  if (process.argv.includes('--jump-only')) {
    await call('Emulation.setDeviceMetricsOverride', { width: 1080, height: 630, deviceScaleFactor: 1, mobile: false });
    await checkJumpToLatest();
    break fixture;
  }
  await evaluate(`document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))`);
  assert.deepEqual(await evaluate(`(() => {
    const added = document.querySelector('.message-lines-added'), removed = document.querySelector('.message-lines-removed');
    return [added.textContent, getComputedStyle(added).color, removed.textContent, getComputedStyle(removed).color];
  })()`), ['+17', 'rgb(48, 209, 88)', '−4', 'rgb(255, 69, 58)']);
  const replyLayout = await evaluate(`(() => {
    const message = document.querySelector('[data-message-id="01900000-0000-7000-8000-000000000001:reply"]');
    const tag = message.querySelector('.message-tag-action'), bounds = tag.getBoundingClientRect();
    return { contentBottom: tag.previousElementSibling.getBoundingClientRect().bottom, tagTop: bounds.top, tagBottom: bounds.bottom,
      metadataTops: [...message.querySelectorAll('.tool-summary, .message-change-stat')].map(e => e.getBoundingClientRect().top) };
  })()`);
  assert.ok(replyLayout.tagTop >= replyLayout.contentBottom, 'Tag follows the reply content');
  assert.ok(replyLayout.tagTop - replyLayout.contentBottom <= 8, 'Tag stays close to the reply');
  assert.equal(replyLayout.metadataTops.length, 3, 'fixture includes tools, duration and changed lines');
  assert.ok(replyLayout.metadataTops.every(top => top >= replyLayout.tagBottom), 'Tag precedes all execution metadata');
  assert.equal(await evaluate(`document.querySelectorAll('.message-entering').length`), 0, 'initial history stays still');
  await evaluate(`window.messageEntrances = 0; document.addEventListener('animationstart', event => { if (event.animationName === 'message-enter') window.messageEntrances++; });`);
  // A first-ever pasted image-only Enter send must clear its inline decorator too.
  await evaluate(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 40;
    canvas.getContext('2d').fillRect(0, 0, 40, 40);
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
    const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'First screenshot.png', { type: 'image/png' }));
    const editor = document.querySelector('.composer-editor'); editor.focus();
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  })()`);
  await until(() => evaluate(`!!document.querySelector('.composer-image')`));
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(() => sent.length === 1);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  await until(() => evaluate(`!!document.querySelector('.message.user .message-image-open:not(:disabled)')`));
  await until(() => evaluate(`window.messageEntrances === 1`));
  await until(() => evaluate(`!document.querySelector('.message-entering')`));
  assert.equal(await evaluate(`[...document.querySelectorAll('.message.user')].some(message => message.textContent.includes('Please look'))`), false);
  assert.equal(await evaluate(`document.querySelector('.message-image-name').textContent`), 'First screenshot.png');
  assert.equal(await evaluate(`document.querySelectorAll('.message-images img').length`), 0, 'sent images use filename chips, not thumbnails');
  await until(() => evaluate(`(() => { const e = document.querySelector('.messages'); return e.scrollHeight - e.scrollTop - e.clientHeight < 1; })()`));
  const sentImagePoint = await evaluate(`(() => { const r = document.querySelector('.message-image-open').getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 }; })()`);
  await call('Input.dispatchMouseEvent', { type:'mouseMoved', ...sentImagePoint });
  await until(() => evaluate(`!!document.querySelector('.image-hover-preview')`));
  await call('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', clickCount:1, ...sentImagePoint });
  await call('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...sentImagePoint });
  await until(() => evaluate(`!document.querySelector('.image-hover-preview')`));
  await until(() => evaluate(`!!document.querySelector('.chat-image-modal img')`));
  await evaluate(`document.querySelector('.chat-image-modal [aria-label="Close dialog"]').click()`);
  await until(() => evaluate(`!document.querySelector('.chat-image-modal')`));
  historyImage = sent[0].images[0];
  queuedRuns.push({ requestId: savedImageRequestId, prompt: sent[0].prompt,
    imageCount: 1, imageNames: ['First screenshot.png'], imageOnly: true, terminated: true, frames: [{ seq: 1, type: 'done', text: 'Saved image fixture.' }] });
  await workbench.refresh();
  await until(() => evaluate(`document.querySelectorAll('.message-image').length === 2`));
  const savedImageChip = `[data-message-id="${savedImageRequestId}:user"] .message-image-open`;
  await until(() => evaluate(`!!document.querySelector('${savedImageChip}:not(:disabled)')`));
  await evaluate(`document.querySelector('${savedImageChip}').scrollIntoView({ block: 'center' })`);
  await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  assert.equal(imageReads, 0, 'scrolling a saved image into view does not fetch the original');
  const savedImagePoint = await evaluate(`(() => {
    const rect = document.querySelector('${savedImageChip}').getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...savedImagePoint });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...savedImagePoint });
  const savedImageSource = `data:${historyImage.mediaType};base64,${historyImage.dataBase64}`;
  await until(() => evaluate(`(() => {
    const image = document.querySelector('.chat-image-modal img');
    return image?.complete && image.naturalWidth === 40 && image.naturalHeight === 40 &&
      image.src === ${JSON.stringify(savedImageSource)};
  })()`));
  assert.equal(imageReads, 1, 'opening the saved image fetches its original once');
  await evaluate(`document.querySelector('.chat-image-modal [aria-label="Close dialog"]').click()`);
  await until(() => evaluate(`!document.querySelector('.chat-image-modal')`));
  await until(() => evaluate(`document.querySelectorAll('.message.user .message-image-open:not(:disabled)').length === 2`));
  assert.equal(await evaluate(`window.messageEntrances`), 1, 'history refresh cannot replay the entrance or animate older messages');
  assert.equal(await evaluate(`[...document.querySelectorAll('.message.user')].some(message => message.textContent.includes('Please look'))`), false);
  sent.length = 0; attempted.length = 0;
  const markdown = await evaluate(`(() => {
    const tables = [...document.querySelectorAll('.message table')];
    return {
      count: tables.length,
      headers: [...(tables[0]?.querySelectorAll('th') ?? [])].map(cell => cell.textContent),
      rows: tables[0]?.querySelectorAll('tbody tr').length,
      strong: tables[0]?.querySelector('td strong')?.textContent,
      code: tables[0]?.querySelector('td code')?.textContent,
      link: tables[0]?.querySelector('td a')?.getAttribute('href'),
      escapedPipe: tables[0]?.textContent.includes('left|right'),
      alignment: [...(tables[1]?.querySelectorAll('tbody td') ?? [])].slice(0, 3).map(cell => getComputedStyle(cell).textAlign),
      codeBlock: document.querySelector('.message pre code')?.textContent,
    };
  })()`);
  assert.deepEqual(markdown, {
    count: 2, headers: ['Area', 'What to bring to desktop'], rows: 3,
    strong: 'Tasks', code: 'search', link: 'https://example.test/attachments', escapedPipe: true,
    alignment: ['left', 'center', 'right'], codeBlock: '| Keep | this as code |\n| --- | --- |\n',
  });
  const measure = () => evaluate(`(() => { const input = document.querySelector('.composer-editor'), send = document.querySelector('.send-button'), composer = document.querySelector('.composer-input');
    return { top: composer.getBoundingClientRect().top, height: composer.getBoundingClientRect().height, sendTop: send.getBoundingClientRect().top,
      disabled: send.disabled, visible: send.getBoundingClientRect().width > 0, draft: input.getAttribute('data-draft'), focused: document.activeElement === input,
      notice: document.querySelector('.composer-footnote').textContent }; })()`);
  assert.equal(await evaluate(`Boolean(document.querySelector('.send-button .lucide-arrow-up'))`), true);
  const quickOpenKey = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
  };
  // A mounted dialog isn't enough: typing must reach its field without a click.
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  for (let attempt = 0; attempt < 2; attempt++) {
    await quickOpenKey('p', 'KeyP', 80, 4);
    await until(() => evaluate(`!!document.querySelector('.quick-input input') && document.activeElement === document.querySelector('.quick-input input')`));
    await call('Input.insertText', { text: 'typed immediately' });
    assert.equal(await evaluate(`document.querySelector('.quick-input input').value`), 'typed immediately');
    await evaluate(`document.querySelector('.quick-open [aria-label="Close dialog"]').focus()`);
    await quickOpenKey('p', 'KeyP', 80, 4);
    await until(() => evaluate(`!!document.querySelector('.quick-input input') && document.activeElement === document.querySelector('.quick-input input')`));
    await quickOpenKey('Escape', 'Escape', 27);
    await until(() => evaluate(`!document.querySelector('dialog[open]')`));
    assert.equal((await measure()).focused, true, 'Escape returns focus to the composer');
  }
  await quickOpenKey('p', 'KeyP', 80, 4);
  await until(() => evaluate(`!!document.querySelector('dialog[open]')`));
  const dialogBounds = await evaluate(`(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const pointer = (type, point) => call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  const inside = { x: dialogBounds.x + 3, y: dialogBounds.y + dialogBounds.height / 2 };
  const outside = { x: dialogBounds.x - 15, y: dialogBounds.y + dialogBounds.height / 2 };
  await pointer('mousePressed', inside); await pointer('mouseReleased', inside);
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), true, 'dialog padding is not backdrop');
  await pointer('mousePressed', inside); await pointer('mouseReleased', outside);
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), true, 'a drag beginning inside must not dismiss');
  await pointer('mousePressed', outside); await pointer('mouseReleased', outside);
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  assert.equal((await measure()).focused, true, 'backdrop dismissal restores composer focus');
  const results = [];
  for (const [width, height, zoom] of [[1280, 800, 1], [1000, 680, 1.3]]) {
    // Electron zoom reduces the CSS viewport; body zoom instead stretches 100dvh below the window.
    await call('Emulation.setDeviceMetricsOverride', { width: Math.round(width / zoom), height: Math.round(height / zoom), deviceScaleFactor: zoom, mobile: false });
    await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    await evaluate(`document.querySelectorAll('.markdown-table')[1].scrollLeft = 0; document.querySelectorAll('.markdown-table')[1].focus()`);
    assert.equal(await evaluate(`(() => {
      const table = document.querySelectorAll('.markdown-table')[1], messages = document.querySelector('.messages');
      return document.activeElement === table && table.scrollLeft === 0 && table.scrollWidth > table.clientWidth
        && messages.scrollWidth <= messages.clientWidth + 1
        && document.documentElement.scrollWidth <= document.documentElement.clientWidth;
    })()`), true, 'wide tables scroll within the message without widening the chat');
    await quickOpenKey('ArrowRight', 'ArrowRight', 39);
    await until(() => evaluate(`document.querySelectorAll('.markdown-table')[1].scrollLeft > 0`));
    await evaluate(`document.querySelector('.messages').scrollTop = 0; document.querySelector('.composer-editor').focus()`);
    if (zoom === 1) {
      const capture = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(output, 'markdown-tables.png'), Buffer.from(capture.data, 'base64'));
    }
    await evaluate(`void (window.retainedMessageLink = document.querySelector('.message a'))`);
    await call('Input.insertText', { text: 'Typing a draft. ' });
    await new Promise(r => setTimeout(r, 100));
    const before = await measure(); assert.equal(before.disabled, false); assert.equal(before.focused, true);
    assert.equal(await evaluate(`window.retainedMessageLink === document.querySelector('.message a')`), true, 'typing must preserve existing message links instead of remounting history');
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
    assert.equal(await evaluate(`window.retainedMessageLink === document.querySelector('.message a')`), true, 'fresh workspace snapshots must preserve unchanged message content');
    connection.view.presence.readOnly = true; workbench.reconcile();
    await until(async () => (await measure()).notice === 'Waiting for the computer connection…');
    const viewing = await measure(); assert.equal(viewing.disabled, true); assert.equal(viewing.top, after.top); assert.equal(viewing.sendTop, after.sendTop);
    connection.view.presence.readOnly = false; workbench.reconcile();
    await until(async () => !(await measure()).disabled);
    results.push({ width, height, zoom, before, pendingRefresh, during, after, viewing });
  }
  // Exercise a native file drop through Chrome, then the renderer/IPC/workbench path.
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.body.style.zoom = 1; document.querySelector('.composer-editor').focus()`);
  const draft = (await measure()).draft;
  const screenshot = path.join(output, 'Screenshot 2026-11-11 at 7.37.49 PM.png');
  const fixturePng = (await call('Page.captureScreenshot', { format: 'png', clip: { x: 250, y: 100, width: 780, height: 400, scale: 1 } })).data;
  await writeFile(screenshot, Buffer.from(fixturePng, 'base64'));
  const drop = async files => {
    const { x, y } = await evaluate(`(() => { const r = document.querySelector('.composer-editor').getBoundingClientRect(); return {x: r.x + 30, y: r.y + 20}; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await call('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
  };
  const geometry = async () => { const { top, height, sendTop } = await measure(); return { top, height, sendTop }; };
  const inlineDraft = () => evaluate(`[...document.querySelector('.composer-editor p').childNodes].map(n => n.querySelector?.('.composer-image') ? '[image]' : n.textContent).join('')`);
  const longNamePrefix = `${'W'.repeat(48)}👩‍💻`;
  for (const [name, label] of [
    [`${'W'.repeat(46)}.png`, `${'W'.repeat(46)}.png`],
    [`${longNamePrefix} long screenshot.png`, `${longNamePrefix}…`],
  ]) {
    const file = path.join(output, name);
    await writeFile(file, Buffer.from(fixturePng, 'base64'));
    await drop([file]);
    await until(() => evaluate(`!!document.querySelector('.composer-image-name')`));
    const chip = await evaluate(`(() => {
      const editor = document.querySelector('.composer-editor');
      const label = editor.querySelector('.composer-image-name');
      const remove = label.parentElement.querySelector('button');
      const wideHeight = label.parentElement.getBoundingClientRect().height;
      editor.style.maxWidth = '260px';
      const narrowHeight = label.parentElement.getBoundingClientRect().height;
      const clipped = label.scrollWidth > label.clientWidth;
      const removeVisible = remove.getBoundingClientRect().right <= editor.getBoundingClientRect().right;
      editor.style.removeProperty('max-width');
      return { label: label.textContent, title: label.title, remove: remove.getAttribute('aria-label'), wideHeight, narrowHeight, clipped, removeVisible };
    })()`);
    assert.equal(chip.label, label);
    assert.equal(chip.title, name);
    assert.equal(chip.remove, `Remove ${name}`);
    assert.equal(chip.narrowHeight, chip.wideHeight, 'filename never adds a second line');
    assert.equal(chip.clipped, true, 'filename ellipsizes in a narrow composer');
    assert.equal(chip.removeVisible, true, 'the remove button stays inside the composer');
    await evaluate(`document.querySelector('.composer-image button').click()`);
    await until(() => evaluate(`!document.querySelector('.composer-image')`));
  }
  console.log('PASS: dropped filenames stay on one line, truncate after 50 characters, and retain their full name.');
  const pasteImages = async (count = 1) => evaluate(`(() => {
    const clipboard = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(fixturePng)}), char => char.charCodeAt(0));
    for (let i = 0; i < ${count}; i++) clipboard.items.add(new File([bytes], 'Copied image.png', { type: 'image/png' }));
    clipboard.setData('text/plain', 'https://example.test/copied-image.png');
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard });
    document.querySelector('.composer-editor').dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  assert.equal(await pasteImages(), true, 'file paste is handled instead of inserting its accompanying URL');
  await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 1`));
  assert.equal((await measure()).draft.trim(), draft.trim(), 'pasting an image retains the text draft');
  await pasteImages(6);
  await until(() => evaluate(`document.body.textContent.includes('Attach up to 6 files and images')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 1, 'paste enforces the existing combined attachment limit');
  await evaluate(`document.querySelector('[aria-label="Remove Copied image.png"]').click()`);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  console.log('PASS: clipboard images attach once, preserve text, suppress accompanying URLs and respect attachment limits.');
  for (const { text, offset, count, blur } of [
    { text: 'Beforeafter', offset: 6, count: 1 },
    { text: 'Before after', offset: 6, count: 1 },
    { text: 'Before after', offset: 7, count: 2 },
    { text: 'Before after', offset: 7, count: 1, blur: true },
  ]) {
    await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
    await call('Input.insertText', { text });
    await evaluate(`window.getSelection().collapse(document.querySelector('.composer-editor [data-lexical-text]').firstChild, ${offset})`);
    if (blur) await evaluate(`document.querySelector('.send-button').focus()`);
    await drop(Array(count).fill(screenshot));
    await until(() => evaluate(`document.querySelectorAll('.composer-image').length === ${count}`));
    const chips = Array(count).fill('[image]').join(' ');
    assert.equal(await inlineDraft(), `Before ${chips} after`, 'drop keeps the typing caret and adds only the missing spaces');
    await call('Input.insertText', { text: 'typed ' });
    assert.equal(await inlineDraft(), `Before ${chips} typed after`, 'typing resumes after the chip and its trailing space');
  }
  console.log('PASS: file drops retain the typing caret after blur, preserve surrounding text and separate multiple chips with spaces.');
  const hover = async selector => {
    const point = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  };
  const leavePreview = () => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await hover('.composer-image');
  await leavePreview();
  await evaluate(`new Promise(resolve => setTimeout(resolve, 250))`);
  assert.equal(await evaluate(`!!document.querySelector('.image-hover-preview')`), false, 'passing over a chip does not leave a delayed preview');
  await hover('.composer-image');
  await until(() => evaluate(`!!document.querySelector('.image-hover-preview img')`));
  const preview = await evaluate(`(() => {
    const p = document.querySelector('.image-hover-preview'), r = p.getBoundingClientRect();
    const chip = document.querySelector('.composer-image').getBoundingClientRect();
    return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, chipTop:chip.top,
      width:innerWidth, height:innerHeight, animation:getComputedStyle(p).animationName,
      focused:document.activeElement === document.querySelector('.composer-editor') };
  })()`);
  assert.ok(preview.left >= 0 && preview.right <= preview.width && preview.top >= 0 && preview.bottom <= preview.height);
  assert.ok(preview.bottom <= preview.chipTop, 'composer preview floats above the chip');
  assert.equal(preview.focused, true, 'hover never takes typing focus');
  assert.equal(preview.animation, 'image-preview-open');
  await evaluate(`Promise.all(document.querySelector('.image-hover-preview').getAnimations().map(animation => animation.finished))`);
  await writeFile(path.join(output, 'attachment-hover.png'), Buffer.from((await call('Page.captureScreenshot', { format:'png' })).data, 'base64'));
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!document.querySelector('.image-hover-preview')`));
  await leavePreview();
  await call('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await hover('.composer-image');
  await until(() => evaluate(`!!document.querySelector('.image-hover-preview')`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.image-hover-preview')).animationName`), 'none');
  await evaluate(`document.querySelector('.composer-editor').dispatchEvent(new Event('scroll'))`);
  await until(() => evaluate(`!document.querySelector('.image-hover-preview')`));
  await leavePreview();
  await call('Emulation.setEmulatedMedia', { features: [] });
  console.log('PASS: attachment hover previews fit the viewport, preserve focus, animate subtly, respect reduced motion and dismiss on exit, Escape or scroll.');
  await call('Input.insertText', {text:'new '});
  assert.equal((await measure()).draft, 'Before  typed new after');
  await evaluate(`(() => { const node=document.querySelector('.composer-image-node'), parent=node.parentNode; window.getSelection().collapse(parent, [...parent.childNodes].indexOf(node)+1); })()`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  assert.equal((await measure()).draft, 'Before  typed new after', 'deleting a chip retains surrounding text');
  await quickOpenKey('z', 'KeyZ', 90, 4);
  await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 1`));
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await quickOpenKey('a', 'KeyA', 65, 4);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(async () => (await measure()).draft === '');
  const emptyEditor = await evaluate(`(() => { const r = document.querySelector('.composer-editor').getBoundingClientRect(); return {x: r.x + 10, y: r.y + 10}; })()`);
  await pointer('mousePressed', emptyEditor); await pointer('mouseReleased', emptyEditor);
  // A real keydown distinguishes typing from macOS autocorrection after deletion.
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'T', code: 'KeyT', windowsVirtualKeyCode: 84 });
  await call('Input.insertText', {text:draft});
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'T', code: 'KeyT', windowsVirtualKeyCode: 84 });
  await until(async () => (await measure()).draft === draft);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  console.log('PASS: screenshots insert at the typing caret, text flows around them, and keyboard deletion/undo preserves text and image data.');
  const attachmentLayouts = [];
  for (const [width, height, zoom, sidebars] of [[1280, 800, 1, false], [1000, 680, 1.3, false], [1000, 680, 1.3, true]]) {
    await call('Emulation.setDeviceMetricsOverride', { width: Math.round(width / zoom), height: Math.round(height / zoom), deviceScaleFactor: zoom, mobile: false });
    if (sidebars) {
      await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click(); document.querySelector('[aria-label^="Toggle files"]').click()`);
      await until(() => evaluate(`Boolean(document.querySelector('.sidebar') && document.querySelector('.explorer-sidebar'))`));
    }
    const empty = await geometry();
    await drop([screenshot]);
    await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 1 && !document.querySelector('.send-button').disabled`));
    if (!sidebars) assert.deepEqual(await geometry(), empty, 'one inline screenshot fits without a separate attachment row');
    assert.equal(await evaluate(`document.querySelector('.composer-image > span').textContent`), 'Screenshot 2026-11-11 at 7.37.49 PM.png');
    assert.equal(await evaluate(`document.querySelector('.composer-image img')`), null, 'attachments use a file icon, not a thumbnail');
    if (zoom === 1) {
      const capture = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path.join(output, 'inline-screenshot.png'), Buffer.from(capture.data, 'base64'));
    }
    await drop(Array(5).fill(screenshot));
    await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 6 && !document.querySelector('.send-button').disabled`));
    assert.ok((await geometry()).height <= empty.height + 160, 'inline chips wrap within the bounded message area');
    const sendLayout = await evaluate(`(() => {
      const send = document.querySelector('.send-button'), rect = send.getBoundingClientRect();
      return { reachable: send.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight };
    })()`);
    const capture = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, `inline-screenshots-${width}-${zoom}${sidebars ? '-sidebars' : ''}.png`), Buffer.from(capture.data, 'base64'));
    assert.ok(sendLayout.reachable && sendLayout.overflow <= 0, `attachments keep Send reachable without widening the window: ${JSON.stringify({ width, height, zoom, sidebars, ...sendLayout })}`);
    await evaluate(`document.querySelector('.composer-editor').focus()`);
    for (let index = 0; index < 12; index++) {
      if (await evaluate(`document.activeElement === [...document.querySelectorAll('.composer-image button')].at(-1)`)) break;
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
    assert.equal(await evaluate(`(() => {
      const button = [...document.querySelectorAll('.composer-image button')].at(-1), rect = button.getBoundingClientRect();
      const strip = document.querySelector('.composer-editor').getBoundingClientRect();
      return document.activeElement === button && rect.left >= strip.left && rect.right <= strip.right + 1;
    })()`), true, 'keyboard focus scrolls the last removal control into view');
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 5`));
    assert.equal((await measure()).focused, true, 'removing a screenshot returns focus to the draft');
    for (let remaining = 4; remaining >= 0; remaining--) {
      await evaluate(`document.querySelector('.composer-image button').click()`);
      await until(() => evaluate(`document.querySelectorAll('.composer-image').length === ${remaining}`));
    }
    assert.deepEqual(await geometry(), empty, 'removing all screenshots preserves composer geometry');
    assert.equal((await measure()).draft.trim(), draft.trim());
    attachmentLayouts.push({ width, height, zoom, sidebars, geometry: empty });
    if (sidebars) {
      await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click(); document.querySelector('[aria-label^="Toggle files"]').click()`);
      await until(() => evaluate(`!document.querySelector('.sidebar') && !document.querySelector('.explorer-sidebar')`));
    }
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.body.style.zoom = 1`);
  await drop([screenshot]);
  await until(() => evaluate(`document.querySelectorAll('.composer-image').length === 1`));
  assert.equal((await measure()).draft.trim(), draft.trim());
  assert.equal((await measure()).focused, true);
  const attachedDraft = (await measure()).draft;
  rejectSend = true;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => evaluate(`document.body.textContent.includes('Fixture rejected this message')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 1);
  assert.equal((await measure()).draft.trim(), draft.trim());
  const imagePayload = attempted.at(-1).images[0].dataBase64;
  assert.equal(Buffer.from(imagePayload, 'base64').subarray(1, 4).toString(), 'PNG');
  rejectSend = false;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => evaluate(`!document.querySelector('.composer-image') && !document.querySelector('.composer-editor').getAttribute('data-draft')`));
  await until(() => sent.length === 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].prompt, attachedDraft);
  assert.deepEqual(sent[0].images, [{ name: path.basename(screenshot), mediaType: 'image/png', dataBase64: imagePayload }]);
  await drop([screenshot]);
  await until(() => evaluate(`Boolean(document.querySelector('.composer-image'))`));
  await evaluate(`document.querySelector('[aria-label="Remove Screenshot 2026-11-11 at 7.37.49 PM.png"]').click()`);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  assert.equal((await measure()).disabled, true);
  await drop([screenshot]);
  await until(() => evaluate(`Boolean(document.querySelector('.composer-image'))`));
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const entrancesBeforeReducedMotion = await evaluate(`window.messageEntrances`);
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => sent.length === 2);
  assert.equal(sent[1].prompt, 'Please look at the attached images.');
  assert.deepEqual(sent[1].images, sent[0].images);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  await until(() => evaluate(`!document.querySelector('.message-entering')`));
  assert.equal(await evaluate(`window.messageEntrances`), entrancesBeforeReducedMotion, 'Reduce Motion sends without an entrance animation');
  await call('Emulation.setEmulatedMedia', { features: [] });
  await quickOpenKey('z', 'KeyZ', 90, 4);
  assert.equal(await evaluate(`document.querySelector('.composer-image')`), null, 'undo cannot resurrect a successfully sent image-only draft');
  await drop(Array(7).fill(screenshot));
  await until(() => evaluate(`document.body.textContent.includes('Attach up to 6 files and images')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  // Documents now pre-upload at selection, including files smaller than 10 MB.
  connection.view.presence.runtime = { protocol: 1, features: ['code', 'file-upload'],
    permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
    } };
  workbench.reconcile();
  const invalid = path.join(output, 'unsupported.txt'); await writeFile(invalid, 'Not an image');
  await drop([invalid]);
  await until(() => evaluate(`document.querySelector('[data-attachment-kind="file"]')?.textContent.includes('unsupported.txt')`));
  await evaluate(`document.querySelector('[data-attachment-kind="file"] button').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-attachment-kind="file"]')`), null);
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await call('Input.insertText', { text: 'Existing text' });
  const pdf = path.join(output, 'Report.pdf'); await writeFile(pdf, '%PDF-1.4\nfixture');
  await drop([pdf]);
  await until(() => evaluate(`document.querySelector('.composer-editor [data-attachment-kind="file"]')?.textContent.includes('Report.pdf')`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor [data-attachment-kind="file"] svg').classList.contains('lucide-file-text')`), true, 'PDF uses an inline document icon');
  await call('Input.insertText', { text: 'Read this report ' });
  assert.equal((await measure()).draft, 'Existing text  Read this report ', 'typing follows an automatic space after the PDF chip at the caret');
  assert.equal(await evaluate(`document.querySelector('.composer-files')`), null, 'documents have no separate attachment row');
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('.composer-image')`));

  const pasted = 'Pasted line 🌿\n'.repeat(800) + 'Final pasted line';
  await evaluate(`(() => {
    const input = document.querySelector('.composer-editor'); input.focus();
    const clipboard = new DataTransfer(); clipboard.setData('text/plain', ${JSON.stringify(pasted)});
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
  })()`);
  await until(() => evaluate(`!!document.querySelector('.composer-pasted-text')`));
  assert.equal(await evaluate(`document.querySelector('.pasted-text-preview').textContent`), pasted);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.pasted-text-preview')).webkitLineClamp`), '4');
  assert.ok((await measure()).draft.length < 8000, 'large paste uses the existing document transport');
  await evaluate(`document.querySelector('.composer-pasted-text .message-expand').click()`);
  assert.equal(await evaluate(`document.querySelector('.composer-pasted-text .message-expand').getAttribute('aria-expanded')`), 'true');
  await evaluate(`document.querySelector('.composer-pasted-text .message-expand').click()`);
  await writeFile(path.join(output, 'large-paste.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('.composer-pasted-text')`));
  await quickOpenKey('z', 'KeyZ', 90, 4);
  await until(() => evaluate(`document.querySelector('.pasted-text-preview')?.textContent === ${JSON.stringify(pasted)}`));
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('.composer-pasted-text')`));

  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  // Keep both a history response and acceptance outstanding: Enter must still
  // publish the pending message, without acknowledging delivery or resending it.
  hold = true; release = undefined;
  const refresh = workbench.refresh(); await until(() => release);
  holdAcceptance = true;
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  // A native key event distinguishes typing from autocorrection after clearing the PDF draft.
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'S', code: 'KeyS', windowsVirtualKeyCode: 83 });
  await call('Input.insertText', { text: 'Show my message immediately' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'S', code: 'KeyS', windowsVirtualKeyCode: 83 });
  await until(async () => (await measure()).draft === 'Show my message immediately');
  await evaluate(`(() => {
    document.querySelector('.composer-editor').addEventListener('keydown', () => { window.sendStarted = performance.now(); }, { once: true });
    window.queueFlashes = 0;
    window.sendObserver = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes)
        if (node instanceof Element && (node.matches('.queue') || node.querySelector('.queue'))) window.queueFlashes++;
      if (window.sendVisibleMs === undefined && [...document.querySelectorAll('.message.user')].some(node => node.textContent === 'Show my message immediately')) {
        window.sendVisibleMs = performance.now() - window.sendStarted;
      }
    });
    window.sendObserver.observe(document.querySelector('.chat-panel'), { childList: true, subtree: true });
  })()`);
  const beforeSend = sent.length;
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(() => evaluate(`Number.isFinite(window.sendVisibleMs)`)).catch(async error => { console.error('Send state:', await measure(), sent.at(-1)?.prompt, await evaluate(`[...document.querySelectorAll('.message.user')].map(node => node.textContent)`)); throw error; });
  const sendVisibleMs = await evaluate(`window.sendVisibleMs`);
  assert.ok(sendVisibleMs < 250, `pending message took ${sendVisibleMs}ms to appear`);
  assert.equal(sent.length, beforeSend + 1);
  assert.equal((await measure()).draft, '', 'clear the composer before delivery is confirmed');
  assert.equal(await evaluate(`Boolean(document.querySelector('.send-button .lucide-arrow-up'))`), true, 'follow-ups keep the send arrow');
  assert.equal(await evaluate(`Boolean(document.querySelector('.queue'))`), false);
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Stop agent"]'))`), false, 'sending does not expose Stop');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.equal(sent.length, beforeSend + 1, 'repeated Enter must not duplicate a pending send');
  await new Promise(resolve => setTimeout(resolve, 1200));
  hold = false; release(); await refresh;
  assert.equal(await evaluate(`[...document.querySelectorAll('.message.user')].filter(node => node.textContent === 'Show my message immediately').length`), 1);
  holdAcceptance = false; holdStartup = true; confirmSend();
  await until(() => evaluate(`!document.querySelector('.composer-editor').getAttribute('data-draft') && !document.querySelector('.queue-message')`));
  await workbench.refresh();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(await evaluate(`Boolean(document.querySelector('.queue'))`), false, 'the queued receipt does not move an idle send out of chat');
  assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Stop agent"]'))`), false);
  holdStartup = false; startSend();
  await until(() => evaluate(`[...document.querySelectorAll('.message.assistant')].filter(node => node.querySelector('p')?.textContent === 'Message received.').length === 3`));
  assert.equal(await evaluate(`window.queueFlashes`), 0, 'the queue never mounts for the idle send');
  await evaluate(`window.sendObserver.disconnect()`);
  assert.equal(await evaluate(`[...document.querySelectorAll('.message.user')].filter(node => node.textContent.includes('Show my message immediately')).length`), 1);
  // A large screenshot is prepared within the shared inline payload bounds.
  await evaluate(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 3200; canvas.height = 1800;
    canvas.getContext('2d').fillRect(0, 0, 3200, 1800);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([blob], 'large.png', { type: 'image/png' }));
    document.querySelector('.composer-editor').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  })()`);
  await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Remove large.png"]'))`));
  await evaluate(`document.querySelector('[aria-label="Remove large.png"]').click()`);
  const beforeQueueEdits = sent.length;
  queuedImages = [{ mediaType: 'image/png', dataBase64: fixturePng }];
  queuedRuns = [
    { requestId: '01900000-0000-7000-8000-000000000011', prompt: 'Edit this follow-up with its image', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] },
    { requestId: '01900000-0000-7000-8000-000000000012', prompt: 'Send this while paused', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] },
  ];
  connection.view.presence.runtime = { protocol: 1, features: ['code', 'models', 'queue-control', 'queue-draft', 'queue-pause', 'steer', 'steer-images', 'steer-unavailable-receipt'],
    permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
    } };
  workbench.reconcile(); await workbench.refresh();
  const edit = `document.querySelector('[aria-label="Edit queued message"]')`;
  await until(() => evaluate(`Boolean(${edit})`));
  await evaluate(`document.querySelector('[aria-label="Hide queued messages"]').click()`);
  assert.equal(await evaluate(`document.querySelector('.queue-messages').getBoundingClientRect().height`), 0, 'collapsed messages leave only the header');
  assert.equal(await evaluate(`document.querySelector('.queue-heading-status').textContent`), 'Up next · 2');
  assert.equal(await evaluate(`!!document.querySelector('.queue-header-controls [role="switch"]') && !!document.querySelector('[aria-label="Pause queue"]')`), true);
  await evaluate(`document.querySelector('[aria-label="Show queued messages"]').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(() => evaluate(`document.querySelector('.queue-toggle').getAttribute('aria-expanded') === 'true'`));
  assert.ok(await evaluate(`document.querySelector('.queue-messages').getBoundingClientRect().height`) > 0, 'keyboard activation expands the retained queue');
  const queueGeometry = await evaluate(`(() => {
    const heading = document.querySelector('.queue-heading').getBoundingClientRect();
    const label = document.querySelector('.queue-heading-status').getBoundingClientRect();
    const icon = document.querySelector('.queue-toggle svg').getBoundingClientRect();
    return { left: label.left - heading.left, right: heading.right - icon.right,
      sizes: [...document.querySelectorAll('.queue-control button')].map(b => [b.offsetWidth, b.offsetHeight]) };
  })()`);
  assert.ok(Math.abs(queueGeometry.left - queueGeometry.right) <= 1, 'heading text and trailing icon have equal optical insets');
  assert.ok(queueGeometry.sizes.every(([w, h]) => w === 26 && h === 26), 'queue controls share one compact hit area');
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Batch mode"] .lucide-hammer')`), true);
  for (const label of ['Pause queue', 'Hide queued messages', 'Edit queued message', 'Remove queued message']) {
    const disabled = await evaluate(`document.querySelector('[aria-label="${label}"]').disabled`);
    if (disabled) {
      const point = await evaluate(`(() => { const b = document.querySelector('[aria-label="${label}"]').parentElement.getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2}; })()`);
      await call('Input.dispatchMouseEvent', { type:'mouseMoved', ...point });
    } else await evaluate(`document.activeElement.blur(); document.querySelector('[aria-label="${label}"]').focus()`);
    await until(() => evaluate(`!!document.querySelector('[role="tooltip"]')`));
    assert.ok(await evaluate(`document.querySelector('[aria-label="${label}"]').getAttribute('aria-describedby')`), 'hover or keyboard focus describes the action');
    if (disabled) await call('Input.dispatchMouseEvent', { type:'mouseMoved', x:0, y:0 });
    else await call('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
    await until(() => evaluate(`!document.querySelector('[role="tooltip"]')`));
  }
  await evaluate(`document.activeElement.blur()`);
  const queueClip = await evaluate(`(() => { const r = document.querySelector('.queue').getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, scale:1 }; })()`);
  await writeFile(path.join(output, 'queue-controls.png'), Buffer.from((await call('Page.captureScreenshot', { format:'png', clip:queueClip })).data, 'base64'));

  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`), false, 'waiting follow-ups do not expose Stop');
  assert.equal(await evaluate(`!!document.querySelector('.send-button .lucide-arrow-up')`), true);
  queuedRuns.unshift({ requestId: '01900000-0000-7000-8000-000000000010', prompt: 'Current work', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'running' }] });
  await workbench.refresh();
  await until(() => evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`));
  assert.equal(await evaluate(`!!document.querySelector('.send-button .lucide-arrow-up')`), true, 'running turns still use a send arrow');
  await evaluate(`document.querySelector('[aria-label="Pause queue"]').click()`);
  await until(() => evaluate(`!!document.querySelector('[aria-label="Resume queue"]:not(:disabled)')`));
  assert.equal(await evaluate(`document.querySelector('.queue-heading').textContent.includes('Paused queue')`), true);
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`), true, 'pausing leaves the active turn running');
  assert.equal(await evaluate(`!!document.querySelector('.queue-header-controls [role="switch"]') && !!document.querySelector('.queue-header-controls .lucide-play')`), true);
  await writeFile(path.join(output, 'queue-paused.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const sendPaused = `[...document.querySelectorAll('.queue-message')].find(row => row.textContent.includes('Send this while paused')).querySelector('[aria-label="Send to current turn"]')`;
  assert.equal(await evaluate(`${sendPaused}.disabled`), false, 'manual send is enabled while the queue is paused');
  await evaluate(`${sendPaused}.click()`);
  await until(() => evaluate(`document.querySelectorAll('.queue-message').length === 1 && !!document.querySelector('[aria-label="Resume queue"]:not(:disabled)')`));
  assert.equal(await evaluate(`document.querySelector('.queue-message').textContent.includes('Edit this follow-up')`), true);
  assert.equal(await evaluate(`document.querySelector('.queue-heading').textContent.includes('Paused queue')`), true, 'manual send leaves the remaining queue paused');
  assert.equal(queuedRuns[0].steering.at(-1).prompt, 'Send this while paused');
  await evaluate(`document.querySelector('[aria-label="Resume queue"]').click()`);
  await until(() => evaluate(`!!document.querySelector('[aria-label="Pause queue"]:not(:disabled)')`));
  assert.equal(await evaluate(`document.querySelector('.queue-heading').textContent.includes('Up next')`), true);
  console.log('PASS: queue pause/resume sits beside Batch, reflects confirmed state and leaves the active turn running.');
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.insertText', { text: 'Keep my existing draft' });
  assert.equal(await evaluate(`${edit}.disabled`), true);
  await evaluate(`window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await until(() => evaluate(`!${edit}.disabled`));
  rejectWithdrawal = true;
  await evaluate(`${edit}.click()`);
  await until(() => finishWithdrawal);
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('aria-readonly') === 'true'`), true);
  assert.equal(await evaluate(`[...document.querySelectorAll('.queue button:not(.queue-toggle)')].every(b => b.disabled)`), true);
  finishWithdrawal(); finishWithdrawal = undefined;
  await until(() => evaluate(`document.body.textContent.includes('Fixture withdrawal rejected')`));
  assert.equal((await measure()).draft, '');
  assert.equal(await evaluate(`document.querySelectorAll('.queue-message').length`), 1);
  rejectWithdrawal = false;
  await evaluate(`${edit}.click()`);
  await until(() => finishWithdrawal);
  finishWithdrawal(); finishWithdrawal = undefined;
  await until(() => evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft') === 'Edit this follow-up with its image'`));
  assert.equal((await measure()).focused, true);
  assert.equal(await evaluate(`document.querySelector('.composer-image > span').textContent`), 'Image 1');
  assert.equal(await evaluate(`document.querySelectorAll('.queue-message').length`), 0);
  assert.deepEqual(queueActions, ['pause', 'steer', 'resume', 'draft', 'cancel', 'draft', 'cancel']);
  assert.equal(sent.length, beforeQueueEdits, 'editing cannot submit a turn');
  const enter = async (modifiers = 0) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers });
  };
  rejectSteer = true;
  await enter(4);
  await until(() => evaluate(`document.body.textContent.includes('Fixture steering rejected')`));
  assert.equal((await measure()).draft, 'Edit this follow-up with its image');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 1);
  assert.deepEqual(steers[0].images, queuedImages.map(image => ({ ...image, name: 'Image 1' })));
  rejectSteer = false;
  await enter(4);
  await until(async () => !(await measure()).draft);
  await until(() => steers.length === 2);
  assert.equal(steers.length, 2);
  assert.equal(steers[1].targetId, queuedRuns[0].requestId);
  assert.deepEqual(steers[1].images, queuedImages.map(image => ({ ...image, name: 'Image 1' })));
  await until(() => evaluate(`!document.querySelector('.composer-image')`));
  await until(() => evaluate(`[...document.querySelectorAll('.message')].some(m => m.textContent.includes('Edit this follow-up with its image'))`));
  assert.equal(sent.length, beforeQueueEdits, 'Cmd+Enter steers without queueing a new turn');
  assert.equal(await evaluate(`[...document.querySelectorAll('.message')].filter(m => m.textContent.includes('Edit this follow-up with its image')).length`), 1);
  await drop([screenshot]);
  await until(() => evaluate(`!!document.querySelector('.composer-image') && !document.querySelector('.send-button').disabled`));
  holdSteer = true;
  await enter(4);
  await until(() => confirmSteer);
  assert.equal((await measure()).draft, '');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0, 'steering clears images before confirmation');
  await until(() => evaluate(`[...document.querySelectorAll('.message-delivery')].some(note => note.textContent.includes('Sending to Mac mini') && note.previousElementSibling?.querySelector('.message-image-open'))`));
  await call('Input.insertText', { text: 'A normal follow-up' });
  holdSteer = false; confirmSteer();
  await until(() => evaluate(`!document.querySelector('.composer-image') && !document.querySelector('.send-button').disabled`));
  assert.equal(await evaluate(`[...document.querySelectorAll('.message-delivery')].some(note => note.textContent.includes('Sending to Mac mini'))`), false);
  assert.equal((await measure()).draft, 'A normal follow-up', 'typing during delivery retains the new draft but removes sent image IDs');
  assert.equal(await evaluate(`document.querySelector('.composer-image')`), null, 'confirmation cannot restore sent images');
  assert.equal(steers[2].prompt, 'Please look at the attached images.');
  assert.deepEqual(steers[2].images, sent[0].images);
  assert.equal(sent.length, beforeQueueEdits, 'image-only steering does not enqueue a new turn');
  await enter(); await until(() => sent.length === beforeQueueEdits + 1);
  assert.equal(sent.at(-1).prompt, 'A normal follow-up'); assert.equal(sent.at(-1).queue, true);
  assert.equal(steers.length, 3, 'plain Enter keeps queue semantics');
  console.log('PASS: Cmd+Enter sends images to the active turn, Enter queues, rejected steering retains text/images and typing during delivery preserves the new draft.');
  await call('Input.insertText', { text: 'Correction during turn completion' });
  await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
  await drop([screenshot]);
  await until(() => evaluate(`!!document.querySelector('.composer-image') && !document.querySelector('.send-button').disabled`));
  const beforeUnavailable = sent.length;
  const correctionDraft = (await measure()).draft;
  unavailableSteer = true;
  await enter(4);
  await until(() => sent.length === beforeUnavailable + 1);
  await until(() => evaluate(`!document.querySelector('.composer-image') && document.querySelector('.composer-editor').getAttribute('data-draft') === ''`));
  unavailableSteer = false;
  assert.equal((await measure()).draft, '', 'an unavailable turn queues the captured message instead of restoring the composer');
  assert.equal(sent.at(-1).prompt, correctionDraft);
  assert.equal(sent.at(-1).queue, true);
  assert.deepEqual(sent.at(-1).images, sent[0].images);
  assert.equal(await evaluate(`document.body.textContent.includes('This turn cannot accept a correction now.')`), false);
  console.log('PASS: Cmd+Enter queues text and images when the active turn rejects steering as unavailable.');
  // Withhold acceptance to reproduce the image remaining in the composer while queued.
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.insertText', { text: 'Queued screenshot message' });
  await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
  await drop([screenshot]);
  await until(() => evaluate(`!!document.querySelector('.composer-image')`));
  holdAcceptance = true; confirmSend = undefined;
  const previousStartupHold = holdStartup; holdStartup = true;
  connection.view.presence.runtime.features.push('durable-delivery');
  const receivedBefore = workbench.snapshot.workspaces.find(w => w.id === workbench.snapshot.activeId).queue.length;
  await enter(); await until(() => confirmSend);
  await until(() => evaluate(`[...document.querySelectorAll('.queue-message')].some(node => node.textContent.includes('Queued screenshot message'))`));
  await until(() => evaluate(`document.querySelector('.queue-heading-status').textContent === 'Sending to Mac mini… · ${receivedBefore + 1}'`));
  assert.equal(await evaluate(`document.querySelectorAll('.queue-message .message-delivery').length`), 0, 'sending status appears once in the queue header');
  await writeFile(path.join(output, 'queue-sending.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  assert.equal(await evaluate(`(() => {
    const row = [...document.querySelectorAll('.queue-message')].find(node => node.textContent.includes('Queued screenshot message'));
    return !!row.querySelector('.queue-attachments [aria-label="1 image"] svg');
  })()`), true, 'queued screenshots keep a leading image icon after the composer clears');
  assert.equal((await measure()).draft, '');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  await call('Input.insertText', { text: 'Next draft' });
  holdAcceptance = false; confirmSend();
  await until(() => evaluate(`!document.querySelector('.send-button').disabled`));
  await until(() => evaluate(`document.querySelector('.queue-heading-status')?.textContent === 'Up next · ${receivedBefore + 1}'`));
  await writeFile(path.join(output, 'queue-received.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  holdStartup = previousStartupHold; startSend();
  connection.view.presence.runtime.features = connection.view.presence.runtime.features.filter(feature => feature !== 'durable-delivery');
  assert.equal((await measure()).draft, 'Next draft', 'acceptance cannot erase a newer draft');
  await evaluate(`window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await call('Input.insertText', { text: 'Failed follow-up' });
  await drop([screenshot]);
  await until(() => evaluate(`!!document.querySelector('.composer-image')`));
  holdSteer = true; rejectSteer = true; confirmSteer = undefined;
  await enter(4); await until(() => confirmSteer);
  assert.equal((await measure()).draft, '');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 0);
  await call('Input.insertText', { text: 'Newer draft' });
  holdSteer = false; confirmSteer();
  await until(() => evaluate(`!!document.querySelector('.composer-image')`));
  assert.equal((await measure()).draft, 'Failed follow-up  \n\nNewer draft', 'failure restores the sent text without replacing new typing');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-image').length`), 1, 'failure restores each image once');
  rejectSteer = false;
  await evaluate(`window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  console.log('PASS: delayed image sends clear immediately, acceptance preserves newer drafts, and rejection restores text/images alongside new typing.');
  const active = queuedRuns[0]; active.terminated = true;
  const done = { requestId: active.requestId, seq: 2, type: 'done', text: 'Finished' };
  active.frames.push(done); receive({ type: 'frame', frame: done });
  await until(() => evaluate(`!document.querySelector('[aria-label="Stop agent"]')`));
  console.log('PASS: send arrow stays visible; Stop appears only for an active turn and disappears on completion.');
  console.log('PASS: queued edit protects an existing draft, locks actions during withdrawal, retains rejected queues and restores exact text/image bytes with focus.');
  // Use the actual built dialog and host adapter with deliberately reordered model replies.
  const catalogs = {
    claude: [{ id: 'opus', label: 'Opus', efforts: ['high'], isDefault: true, defaultEffort: 'high' }, { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] }],
    codex: [{ id: 'gpt-a', label: 'Codex A', efforts: ['high'], isDefault: true, defaultEffort: 'high' }, { id: 'gpt-b', label: 'Codex B', efforts: ['low'] }],
  };
  const select = async (index, value) => evaluate(`(() => { const field = document.querySelectorAll('dialog[open] select')[${index}]; field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const modelField = 'dialog[open] .model-field select';
  const slider = 'dialog[open] .effort-range';
  const reloadModels = 'dialog[open] [aria-label="Reload models"]';
  const options = () => evaluate(`Array.from(document.querySelector('${modelField}').options, option => option.value)`);
  const catalogReady = () => evaluate(`!document.querySelector('${modelField}').disabled`);
  const resolvedClaude = catalogs.claude.map(model => ({ ...model, resolvedId: `claude-${model.id}-fixture` }));
  await evaluate(`document.querySelector('[aria-label="Model and effort"]').click()`);
  await until(() => modelRequests.length === 1);
  assert.equal(modelRequests[0].provider, 'claude', 'opening settings discovers models without a manual check');
  await select(0, 'codex'); await until(() => modelRequests.length === 2);
  modelRequests[1].resolve(catalogs.codex);
  await until(catalogReady);
  modelRequests[0].resolve(catalogs.claude);
  await evaluate(`new Promise(resolve => setTimeout(resolve, 100))`);
  assert.deepEqual(await options(), ['default', 'gpt-a', 'gpt-b'], 'late Claude discovery cannot replace Codex options');
  await select(1, 'gpt-b');
  assert.equal(await evaluate(`document.querySelector('${slider}').getAttribute('aria-valuetext')`), 'Automatic');
  assert.match(await evaluate(`getComputedStyle(document.querySelector('${slider}')).getPropertyValue('--effort-gradient')`), /#4d7dff/i);
  await evaluate(`document.querySelector('${slider}').focus()`);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  assert.equal(await evaluate(`document.querySelector('${slider}').getAttribute('aria-valuetext')`), 'Low', 'keyboard selects only a supported stop');
  assert.deepEqual(await options(), ['default', 'gpt-a', 'gpt-b'], 'choosing a model leaves the full menu available');
  await evaluate(`document.querySelector('dialog[open] .primary-button').click()`);
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  assert.equal(modelPreferences.get('codex').model, 'gpt-b');
  assert.equal(modelPreferences.get('codex').effort, 'low');
  await evaluate(`document.querySelector('[aria-label="Model and effort"]').click()`);
  await until(catalogReady);
  assert.equal(modelRequests.length, 2, 'reopening uses the fresh worktree catalog');
  assert.equal(await evaluate(`document.querySelector('${modelField}').value`), 'gpt-b', 'saved choice survives reopening');
  await select(0, 'claude'); await until(catalogReady);
  assert.match(await evaluate(`getComputedStyle(document.querySelector('${slider}')).getPropertyValue('--effort-gradient')`), /#ffd166/i);
  await evaluate(`document.querySelector('${reloadModels}').click()`);
  await until(() => modelRequests.length === 3);
  modelRequests[2].reject(Error('Fixture model discovery failed'));
  await until(() => evaluate(`!!document.querySelector('dialog[open] [role="alert"]')`));
  assert.equal(await evaluate(`document.querySelector('dialog[open] .primary-button').disabled`), true);
  await evaluate(`document.querySelector('${reloadModels}').click()`);
  await until(() => modelRequests.length === 4); modelRequests[3].resolve(resolvedClaude);
  await until(catalogReady);
  assert.deepEqual(await options(), ['default', 'opus', 'sonnet']);
  await select(1, 'sonnet');
  await evaluate(`document.querySelector('dialog[open] .primary-button').click()`);
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  assert.equal(modelPreferences.get('claude').model, 'sonnet');
  await until(() => evaluate(`document.querySelector('[aria-label="Model and effort"] span').textContent === 'claude-sonnet-fixture'`));
  assert.equal(await evaluate(`document.querySelector('[aria-label="Model and effort"] .model-effort').textContent`), 'auto');
  const modelCapture = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'composer-model.png'), Buffer.from(modelCapture.data, 'base64'));
  console.log('PASS: model menus load automatically, discard old agent replies, retain full options, save/reopen exact choices and recover from discovery failure.');
  await evaluate(`document.querySelector('[aria-label="Model and effort"]').click()`);
  await until(catalogReady);
  await evaluate(`document.querySelector('${reloadModels}').click()`);
  await until(() => modelRequests.length === 5);
  modelRequests[4].resolve([resolvedClaude[0]]);
  await until(() => evaluate(`document.querySelector('dialog[open] [role="alert"]')?.textContent.includes('saved model')`));
  assert.equal(await evaluate(`document.querySelector('dialog[open] .primary-button').disabled`), true);
  const missingModelCapture = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'model-unavailable.png'), Buffer.from(missingModelCapture.data, 'base64'));
  await evaluate(`document.querySelector('dialog[open] [role="alert"] button').click()`);
  await evaluate(`document.querySelector('dialog[open] .primary-button').click()`);
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  assert.equal(modelPreferences.get('claude').model, 'default');
  assert.equal(modelPreferences.get('claude').effort, 'auto');
  await until(() => evaluate(`document.querySelector('[aria-label="Model and effort"] span').textContent === 'claude-opus-fixture'`));
  console.log('PASS: removed saved models show recovery before saving, and Choose automatically persists without pinning.');
  // Only the picker checks above control reply order. Answer later reconnects
  // so pending catalog reads can't exhaust Chrome's local HTTP connections.
  backgroundCatalogs = { claude: [resolvedClaude[0]], codex: catalogs.codex };
  connection.view.presence.runtime.features.push('workspace-io');
  receive({ type: 'connection', connected: true, presence: connection.view.presence });
  await workbench.refresh();
  const mentionDraft = async text => {
    await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
    await call('Input.insertText', { text });
  };
  const key = async (key, code, keyCode) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
  };
  const sentBeforeMention = sent.length;
  await mentionDraft('Read @license');
  await until(() => evaluate(`document.querySelectorAll('.file-mentions [role="option"]').length === 4`));
  assert.equal(await evaluate(`document.querySelector('.file-mentions [role="option"]').title`), 'LICENSE');
  assert.equal(await evaluate(`!!document.querySelector('.file-mentions [role="option"] svg')`), true);
  await key('ArrowDown', 'ArrowDown', 40); await enter();
  await until(() => evaluate(`document.querySelector('.composer-editor').dataset.draft === 'Read @apps/web/LICENSE '`));
  assert.equal(sent.length, sentBeforeMention, 'Enter selects a file without submitting the draft');
  assert.equal(await evaluate(`!!document.querySelector('.file-mentions')`), false);
  await mentionDraft('Compare @license');
  await until(() => evaluate(`document.querySelectorAll('.file-mentions [role="option"]').length === 4`));
  await evaluate(`document.querySelector('.file-mentions [title="docs/License notes.md"]').click()`);
  await until(() => evaluate(`document.querySelector('.composer-editor').dataset.draft === 'Compare @"docs/License notes.md" '`));
  assert.equal((await measure()).focused, true, 'mouse selection retains composer focus');
  assert.equal(fileReads, 1, 'typing and reopening suggestions share the bounded file index cache');
  await mentionDraft('Before @license after');
  await evaluate(`(() => {
    const root = document.querySelector('.composer-editor');
    const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode();
    window.getSelection().setPosition(text, 'Before @license'.length);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  await until(() => evaluate(`document.querySelectorAll('.file-mentions [role="option"]').length === 4`));
  const mentionBounds = await evaluate(`(() => {
    const menu = document.querySelector('.file-mentions').getBoundingClientRect();
    const editor = document.querySelector('.composer-editor').getBoundingClientRect();
    return { top: menu.top, bottom: menu.bottom, editorTop: editor.top };
  })()`);
  assert.ok(mentionBounds.top >= 0 && mentionBounds.bottom <= mentionBounds.editorTop, 'file menu stays above the editor and inside the viewport');
  await enter();
  await until(() => evaluate(`document.querySelector('.composer-editor').dataset.draft === 'Before @LICENSE  after'`));
  assert.equal(sent.length, sentBeforeMention, 'caret selection preserves surrounding text without sending');
  await mentionDraft('Read @license');
  await until(() => evaluate(`!!document.querySelector('.file-mentions')`));
  await key('Tab', 'Tab', 9);
  await until(() => evaluate(`document.querySelector('.composer-editor').dataset.draft === 'Read @LICENSE '`));
  await mentionDraft('Email me@example.com');
  assert.equal(await evaluate(`!!document.querySelector('.file-mentions')`), false, 'email addresses do not trigger suggestions');
  await mentionDraft('Read @not-a-file');
  await until(() => evaluate(`document.querySelector('.file-mentions')?.textContent.includes('No matching files')`));
  await enter();
  assert.equal(sent.length, sentBeforeMention, 'empty results cannot accidentally submit a partial mention');
  await key('Escape', 'Escape', 27);
  await until(() => evaluate(`!document.querySelector('.file-mentions')`));
  await mentionDraft('Read @license');
  await until(() => evaluate(`document.querySelectorAll('.file-mentions [role="option"]').length === 4`));
  await enter(); await until(() => evaluate(`!document.querySelector('.file-mentions')`));
  await enter(); await until(() => sent.length === sentBeforeMention + 1);
  assert.equal(sent.at(-1).prompt, 'Read @LICENSE ', 'the exact relative file reference reaches the agent');
  console.log('PASS: @file discovery, icons, duplicate filenames, keyboard/mouse choice, quoted paths, caching, empty results, Escape and exact delivery.');
  await checkJumpToLatest();

  async function checkJumpToLatest() {
    holdAcceptance = false; holdStartup = true;
    await until(() => evaluate(`!document.querySelector('.composer-editor').dataset.draft && !document.querySelector('.composer-input[aria-busy=\"true\"]')`));
    const beforeStream = sent.length;
    await workbench.call('send', { workspaceId: workbench.snapshot.activeId, text: 'Streaming motion fixture' });
    await until(() => sent.length === beforeStream + 1);
    const streamId = sent.at(-1).id;
    let streamSeq = 3;
    const stream = frame => receive({ type: 'frame', frame: { requestId: streamId, seq: streamSeq++, ...frame } });
    stream({ type: 'queue_state', state: 'running' });
    await until(() => evaluate(`!!document.querySelector('.message-streaming')`));
    const latest = `document.querySelector('.chat-jump-anchor .chat-jump')`;
    const bottomGap = `(() => {
      const e = document.querySelector('.messages');
      return e.scrollHeight - e.scrollTop - e.clientHeight;
    })()`;
    await evaluate(`(() => {
      const e = document.querySelector('.messages');
      e.scrollTop = 0;
      e.dispatchEvent(new Event('scroll'));
    })()`);
    await until(() => evaluate(`Boolean(${latest})`));
    await evaluate(`${latest}.click()`);
    await until(() => evaluate(`${bottomGap} === 0 && !${latest}`));
    await evaluate(`window.streamSamples = []; window.streamScroll = []; document.querySelector('.messages').addEventListener('scroll', () => window.streamScroll.push(document.querySelector('.messages').scrollTop)); window.streamObserver = new MutationObserver(() => {
      const el = document.querySelector('.message-streaming');
      window.streamSamples.push(el ? [...el.querySelectorAll('p')].map(p => p.textContent).join('|') : '');
    }); window.streamObserver.observe(document.querySelector('.message-streaming'), { childList: true, subtree: true, characterData: true });`);
    const burst = Array.from({ length: 16 }, (_, i) => `Paragraph ${i}: Words arrive together but should become readable in smaller groups.`).join('\n\n');
    stream({ type: 'delta', text: burst });
    await until(() => evaluate(`document.querySelectorAll('.message-streaming p').length === 16 && document.querySelector('.message-streaming p:last-of-type').textContent.endsWith('groups.')`));
    assert.ok(await evaluate(`window.streamSamples.some(Boolean) && window.streamSamples.filter(Boolean).every(sample => ${JSON.stringify(burst.replaceAll('\n\n', '|'))}.startsWith(sample))`), 'streamed updates preserve received text without corrupting it');
    await evaluate(`Promise.all(document.querySelector('.message-streaming p').getAnimations().map(animation => animation.finished))`);
    await evaluate(`window.firstStreamParagraph = document.querySelector('.message-streaming p'); window.repeatedEntrances = 0; window.firstStreamParagraph.addEventListener('animationstart', () => window.repeatedEntrances++);`);
    await until(() => evaluate(`(() => { const e = document.querySelector('.messages'); return e.scrollHeight-e.scrollTop-e.clientHeight < 2; })()`));
    assert.ok(await evaluate(`new Set(window.streamScroll).size >= 3`), 'following new lines eases across multiple frames');
    for (const input of [
      "new WheelEvent('wheel', { deltaY: -2 })",
      "new Event('touchstart')",
      "new KeyboardEvent('keydown', { key: 'PageUp' })",
    ]) {
      await evaluate(`document.querySelector('.messages').dispatchEvent(${input})`);
      await until(() => evaluate(`document.querySelector('.messages').style.overflowAnchor === 'auto'`));
      assert.equal(await evaluate(`Boolean(${latest})`), false, 'intent to scroll does not show Latest near the bottom');
      await evaluate(`(() => { const e = document.querySelector('.messages'); e.scrollTop -= 160; })()`);
      await until(() => evaluate(`Boolean(${latest})`));
      assert.equal(await evaluate(`${latest}.textContent.trim()`), '');
      assert.equal(await evaluate(`${latest}.getAttribute('aria-label')`), 'Jump to latest');
      assert.equal(await evaluate(`Boolean(${latest}.querySelector('.lucide-arrow-down'))`), true);
      await evaluate(`(() => { const e = document.querySelector('.messages'); e.scrollTop = e.scrollHeight; })()`);
      await until(() => evaluate(`!${latest} && document.querySelector('.messages').style.overflowAnchor === 'none'`));
    }

    // Extra trailing space must not make the arrow stick after resizing reveals the last message.
    const beforeLatestResize = await evaluate(`(() => {
      const e = document.querySelector('.messages');
      const body = document.querySelector('.messages-body');
      const padding = body.style.paddingBottom;
      body.style.paddingBottom = parseFloat(padding) + 160 + 'px';
      const end = document.querySelector('.messages-end').getBoundingClientRect().bottom;
      const dock = document.querySelector('.chat-dock').getBoundingClientRect().top;
      e.scrollTop += end - dock - 75;
      return { padding, top: e.scrollTop };
    })()`);
    await until(() => evaluate(`Boolean(${latest})`));
    const scrollSize = await evaluate(`({ width: innerWidth, height: innerHeight, scale: devicePixelRatio })`);
    await call('Emulation.setDeviceMetricsOverride', {
      width: scrollSize.width, height: scrollSize.height + 80, deviceScaleFactor: scrollSize.scale, mobile: false,
    });
    await until(() => evaluate(`${bottomGap} > 60 && !${latest} &&
      document.querySelector('.messages-end').getBoundingClientRect().bottom <= document.querySelector('.chat-dock').getBoundingClientRect().top + 8`));
    assert.ok(Math.abs(await evaluate(`document.querySelector('.messages').scrollTop`) - beforeLatestResize.top) < 1,
      'revealing the latest message on resize hides the arrow without moving the reader');
    assert.equal(await evaluate(`document.querySelector('.messages').style.overflowAnchor`), 'auto');
    const nearLatestShot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, 'latest-near-bottom.png'), Buffer.from(nearLatestShot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', {
      width: scrollSize.width, height: scrollSize.height, deviceScaleFactor: scrollSize.scale, mobile: false,
    });
    await evaluate(`(() => {
      document.querySelector('.messages-body').style.paddingBottom = ${JSON.stringify(beforeLatestResize.padding)};
      const e = document.querySelector('.messages'); e.dispatchEvent(new WheelEvent('wheel', { deltaY: -200 })); e.scrollTop = 0;
    })()`);
    stream({ type: 'delta', text: '\n\nMore text while reading older history.' });
    await until(() => evaluate(`document.querySelector('.message-streaming').textContent.includes('older history.')`));
    assert.equal(await evaluate(`window.firstStreamParagraph === document.querySelector('.message-streaming p')`), true, 'new streamed text preserves already visible blocks');
    assert.equal(await evaluate(`window.repeatedEntrances`), 0, 'existing blocks must not replay their entrance animation');
    assert.equal(await evaluate(`document.querySelector('.messages').scrollTop`), 0, 'streaming must not pull the reader back down');
    await until(() => evaluate(`Boolean(${latest})`));
    const latestShot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, 'latest-history.png'), Buffer.from(latestShot.data, 'base64'));
    await evaluate(`${latest}.click()`);
    const afterJump = '\n\n' + Array.from({ length: 8 }, (_, i) => `Continued after jumping ${i}.`).join('\n\n');
    stream({ type: 'delta', text: afterJump });
    await until(() => evaluate(`document.querySelector('.message-streaming').textContent.includes('Continued after jumping 7.')`));
    await until(() => evaluate(`${bottomGap} < 2 && !${latest}`));
    const followedShot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, 'latest-following.png'), Buffer.from(followedShot.data, 'base64'));
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const final = burst + '\n\nMore text while reading older history.' + afterJump + '\n\nFinal **formatted** answer.';
    stream({ type: 'delta', text: '\n\nFinal **formatted** answer.' });
    await until(() => evaluate(`document.querySelector('.message-streaming strong')?.textContent === 'formatted'`));
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.message-streaming p')).animationName`), 'none');
    stream({ type: 'done', text: final });
    await until(() => evaluate(`!document.querySelector('.message-streaming')`));
    assert.equal(await evaluate(`[...document.querySelectorAll('.message.assistant')].at(-1).querySelector('strong').textContent`), 'formatted');
    await evaluate(`window.streamObserver.disconnect()`);
    console.log('PASS: Latest hides near the bottom, appears in history, and resumes following a streamed reply.');
    console.log('PASS: streamed bursts reveal progressively, follow rendered growth, preserve manual scroll, settle complete Markdown and respect reduced motion.');
  }

  queuedRuns.push({ requestId: '01900000-0000-7000-8000-000000000099', prompt: 'Read this PDF', fileNames: ['Report.pdf'], terminated: true,
    frames: [{ seq: 1, type: 'done', text: 'Read the document.' }] });
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('.message-document')?.textContent.includes('Report.pdf')`));
  const documentStyle = await evaluate(`(() => {
    const chip = document.querySelector('.message-document'), message = chip.closest('.message');
    return { row: getComputedStyle(chip.closest('.message-images')).display, paragraph: getComputedStyle(message.querySelector('p')).display,
      border: getComputedStyle(chip).borderWidth, icon: chip.querySelector('svg').classList.contains('lucide-file-text') };
  })()`);
  assert.deepEqual(documentStyle, { row: 'inline', paragraph: 'inline', border: '1px', icon: true });
  console.log('PASS: PDFs use the same inline chat chips as images with a document icon; dropped documents leave a typing space.');
  connection.view.presence.runtime.features.push('durable-delivery');
  connection.view.presence.computer.name = 'Fixture computer';
  holdAcceptance = true; holdStartup = false; confirmSend = undefined; workbench.reconcile();
  await workbench.call('send', { workspaceId: workbench.snapshot.activeId, text: 'Recover my delivery' });
  await until(() => !!confirmSend);
  await until(() => evaluate(`document.querySelector('.message-delivery')?.textContent.includes('Sending to Fixture computer')`));
  assert.equal(await evaluate(`document.querySelector('.message-delivery').previousElementSibling.matches('.message.user')`), true, 'the sending note sits under the message');
  await evaluate(`document.querySelector('.message-delivery').scrollIntoView({ block: 'center' })`);
  await writeFile(path.join(output, 'message-sending.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  assert.equal(await evaluate(`Boolean(document.querySelector('.message-delivery button'))`), false, 'ordinary delivery needs no manual retry');
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  await until(() => evaluate(`document.querySelector('.message-delivery')?.textContent.includes('Waiting for Fixture computer to reconnect')`));
  connection.view.presence.daemonConnected = true; workbench.reconcile();
  holdAcceptance = false; confirmSend();
  await until(() => evaluate(`!document.querySelector('.message-delivery')`));
  console.log('PASS: pending messages show computer-specific sending/reconnect states and settle automatically after acceptance.');
  holdAcceptance = true;
  await workbench.call('send', { workspaceId: workbench.snapshot.activeId, text: 'Saved during a delivery failure' });
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await call('Input.insertText', { text: 'My next draft' });
  await until(() => evaluate(`[...document.querySelectorAll('.message-delivery button')].some(button => button.textContent === 'Try again')`), 400);
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true);
  assert.ok(await evaluate(`document.querySelector('.chat-panel').textContent.includes('Retry or remove the saved message above.')`));
  await evaluate(`[...document.querySelectorAll('.message-delivery button')].find(button => button.textContent === 'Remove').click()`);
  await until(() => evaluate(`!document.querySelector('.send-button').disabled && document.querySelector('.composer-editor').textContent === 'My next draft'`));
  assert.equal(await evaluate(`Boolean(document.querySelector('.message-delivery'))`), false);
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await key('Backspace', 'Backspace', 8);
  holdAcceptance = false;
  console.log('PASS: a stalled send offers recovery and removing it unlocks Send with the next draft intact.');
  const queuedHandoffText = 'Please review the handoff styling.\n\n' + Array.from({length:24},(_,i)=>`Review detail ${i+1}: preserve the original request and verify the result.`).join('\n');
  // Use the middle of an hour so the renderer’s minute-rounded clock cannot change the label during the check.
  const handoffAt = Date.now() - 90 * 60_000;
  const handoffPrefix = handoffAt.toString(16).padStart(12,'0');
  const handoffRun = { requestId: `${handoffPrefix.slice(0,8)}-${handoffPrefix.slice(8)}-7000-8000-000000000001`, prompt: 'Canonical execution instructions',
    agentHandoff: { sender: 'Desktop Distribution Implementation', message: queuedHandoffText }, terminated: false,
    frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] };
  queuedRuns.push(handoffRun);
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('.queue-message.agent-handoff')?.textContent.includes('Agent message · Desktop Distribution Implementation')`));
  await evaluate(`document.querySelector('.queue-toggle').click()`);
  holdAcceptance = true;
  await workbench.call('send', { workspaceId: workbench.snapshot.activeId, text: 'Saved behind the current queue' });
  await until(() => evaluate(`document.querySelector('.queue-heading-status')?.textContent.includes('Saved message needs attention')`), 400);
  assert.equal(await evaluate(`document.querySelector('.queue-toggle').getAttribute('aria-expanded')`), 'false');
  await evaluate(`document.querySelector('.queue-toggle').click()`);
  await until(() => evaluate(`!!document.querySelector('.queue-message[aria-busy="false"] .message-delivery button')`));
  await evaluate(`[...document.querySelectorAll('.queue-message .message-delivery button')].find(button => button.textContent === 'Remove').click()`);
  await until(() => evaluate(`!document.querySelector('.queue-message .message-delivery')`));
  holdAcceptance = false;
  console.log('PASS: a collapsed queue signals a failed send and offers recovery after expansion.');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.queue-message.agent-handoff .queue-actions button')].map(button => button.ariaLabel)`),
    ['View full agent message', 'Remove queued message', 'Send to current turn', 'Reorder queued message']);
  assert.equal(await evaluate(`document.querySelector('.queue-message.agent-handoff time').textContent`),'1 hr ago');
  assert.equal(await evaluate(`document.querySelector('.queue-message.agent-handoff .agent-handoff-origin').textContent`), 'Agent message · Desktop Distribution Implementation · 1 hr ago');
  assert.equal(await evaluate(`!!document.querySelector('.queue-message.agent-handoff [aria-label="Edit queued message"]')`),false);
  await evaluate(`document.querySelector('.queue-message.agent-handoff [aria-label="View full agent message"]').click()`);
  await until(()=>evaluate(`!!document.querySelector('.queued-agent-message[open]')`));
  assert.equal(await evaluate(`document.querySelector('.queued-agent-message-text').textContent`),queuedHandoffText);
  assert.equal(await evaluate(`!!document.querySelector('.queued-agent-message input, .queued-agent-message textarea, .queued-agent-message [contenteditable]')`),false);
  assert.equal(await evaluate(`document.querySelector('.queued-agent-message').textContent.includes('Canonical execution')`),false);
  assert.equal(await evaluate(`document.querySelector('.queued-agent-message time').getAttribute('datetime')`),new Date(handoffAt).toISOString());
  assert.equal(await evaluate(`!!document.querySelector('.queued-agent-message .agent-handoff-origin time')`), true);
  await writeFile(path.join(output, 'queued-agent-message.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));

  const handoffMessage = `.message.agent-handoff[data-message-id="${handoffRun.requestId}:user"]`;
  handoffRun.frames.push({ seq: 2, type: 'queue_state', state: 'running' });
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${handoffMessage}')?.textContent.includes('Please review')`));
  assert.equal(await evaluate(`!!document.querySelector('.queued-agent-message[open]')`),true,'message stays readable when its queued turn starts');
  await writeFile(path.join(output, 'running-agent-message.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate(`!document.querySelector('.queued-agent-message')`));

  assert.equal(await evaluate(`document.querySelector('${handoffMessage}').textContent.includes('Canonical execution')`), false);
  handoffRun.terminated = true;
  handoffRun.frames.push({ seq: 3, type: 'done', text: 'Handoff reply.' });
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('.queue-message.agent-handoff')`));
  await evaluate(`document.querySelector('${handoffMessage}').scrollIntoView({ block: 'center' })`);
  const handoffStyle = await evaluate(`(() => { const e = document.querySelector('${handoffMessage}');
    return { border: getComputedStyle(e).borderTopColor, label: e.querySelector('.agent-handoff-identity').textContent,
      width: e.getBoundingClientRect().width, viewport: innerWidth }; })()`);
  assert.equal(handoffStyle.border, 'rgb(199, 163, 62)');
  assert.equal(handoffStyle.label, 'Agent message · Desktop Distribution Implementation · 1 hr ago');
  assert.equal(await evaluate(`document.querySelector('${handoffMessage} time').getAttribute('datetime')`),new Date(handoffAt).toISOString());
  assert.ok(handoffStyle.width <= handoffStyle.viewport);
  assert.equal(await evaluate(`Boolean(document.querySelector('${handoffMessage} .agent-handoff-label .lucide-bot'))`), true);
  handoffRun.agentHandoff.sender = 'Another agent';
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${handoffMessage} .agent-handoff-identity')?.textContent === 'Agent message · Another agent · 1 hr ago'`));
  handoffRun.agentHandoff.sender = 'Desktop Distribution Implementation';
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${handoffMessage} .agent-handoff-label')?.textContent.includes('Desktop Distribution Implementation')`));
  assert.ok(await evaluate(`(() => {
    const label = document.querySelector('${handoffMessage} .agent-handoff-label');
    const sender = label.querySelector('[title="Source worktree unavailable"]').getBoundingClientRect();
    const time = label.querySelector('time').getBoundingClientRect();
    return Math.abs(sender.top - time.top) < 2 && time.left - sender.right < 20;
  })()`), 'time sits immediately after the sender');
  const handoffLabel = `document.querySelector('${handoffMessage} .agent-handoff-label')`;
  const checkNarrowHandoff = async (origin, filename) => {
    await evaluate(`${handoffLabel}.style.width = '220px'`);
    try {
      const layout = await evaluate(`(() => {
        const label = ${handoffLabel};
        const bounds = label.getBoundingClientRect();
        const time = label.querySelector('time').getBoundingClientRect();
        return { origin: label.querySelector('.agent-handoff-origin').textContent, width: bounds.width,
          fits: label.scrollWidth <= label.clientWidth && time.left >= bounds.left && time.right <= bounds.right &&
            time.top >= bounds.top && time.bottom <= bounds.bottom };
      })()`);
      assert.deepEqual(layout, { origin, width: 220, fits: true }, 'attribution and timestamp fit the narrow label');
      await writeFile(path.join(output, filename), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
    } finally {
      await evaluate(`${handoffLabel}.style.removeProperty('width')`);
    }
  };
  await checkNarrowHandoff('Agent message · Desktop Distribution Implementation · 1 hr ago', 'agent-handoff-narrow.png');

  const ordinaryHandoff = handoffRun.agentHandoff;
  handoffRun.agentHandoff = { ...ordinaryHandoff, kind: 'team-request',
    owner: { id: '01900000-0000-7000-8000-000000000141', name: 'Fixture Owner', handle: null, avatarUrl: null },
    approvedBy: { id: '01900000-0000-7000-8000-000000000142', name: 'Fixture Approver', handle: null, avatarUrl: null } };
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${handoffMessage} .person-button')?.textContent.includes('Fixture Owner')`));
  assert.equal(await evaluate(`document.querySelector('${handoffMessage} .agent-handoff-origin').textContent`), 'Approved by Fixture Approver · 1 hr ago');
  assert.ok(await evaluate(`(() => {
    const label = document.querySelector('${handoffMessage} .agent-handoff-label');
    const owner = label.querySelector('.person-button').getBoundingClientRect();
    const origin = label.querySelector('.agent-handoff-origin').getBoundingClientRect();
    return owner.bottom <= origin.top;
  })()`), 'team request owner sits above the approval details');
  await checkNarrowHandoff('Approved by Fixture Approver · 1 hr ago', 'team-request-narrow.png');
  await writeFile(path.join(output, 'agent-handoff.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  console.log('PASS: yellow agent handoff border and sender label survive queue, running and completed history; queue actions remain.');
  handoffRun.agentHandoff = ordinaryHandoff;
  const longHandoff = Array.from({ length: 30 }, (_, i) => `Handoff line ${i + 1}`).join('\n');
  handoffRun.agentHandoff.message = longHandoff;
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('${handoffMessage}')?.textContent.includes('Handoff line 30')`));
  await until(() => evaluate(`document.querySelector('${handoffMessage} .message-expand')?.textContent === 'Read more'`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${handoffMessage} .message-preview')).webkitLineClamp`), '10');
  await evaluate(`document.querySelector('${handoffMessage} .message-expand').click()`);
  assert.equal(await evaluate(`document.querySelector('${handoffMessage} .message-expand').getAttribute('aria-expanded')`), 'true');
  assert.ok(await evaluate(`document.querySelector('${handoffMessage}').innerText.includes('Handoff line 30')`));
  await evaluate(`document.querySelector('${handoffMessage} .message-expand').click()`);
  handoffRun.agentHandoff.message = 'Please review the handoff styling.';
  await workbench.refresh();
  await until(() => evaluate(`!document.querySelector('${handoffMessage} .message-expand')`));
  // Hover actions stay inside their message, close to assistant text, and below the composer.
  for (const role of ['user', 'assistant']) {
    const selector = `.message.${role} [aria-label="Tag this message"]`;
    await evaluate(`document.querySelector('${selector}').scrollIntoView({ block: 'center' })`);
    const bounds = await evaluate(`(() => {
      const button = document.querySelector('${selector}'), b = button.getBoundingClientRect(), m = button.closest('.message').getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height, left: m.left, right: m.right, top: m.top, bottom: m.bottom };
    })()`);
    assert.ok(bounds.x >= bounds.left && bounds.x + bounds.width <= bounds.right && bounds.y >= bounds.top && bounds.y + bounds.height <= bounds.bottom, 'Tag fits inside its message');
    assert.ok(bounds.height <= 24, 'Tag is compact');
    if (role === 'assistant') assert.ok(bounds.x - bounds.left <= 4, 'assistant Tag stays beside the response text');
    for (const point of [{ x: bounds.x + 3, y: bounds.y - 2 }, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }]) {
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('${selector}')).opacity`), '1', 'Tag stays visible while moving onto it');
    }
    if (role === 'assistant') await writeFile(path.join(output, 'tag-placement.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  }
  await evaluate(`(() => {
    const button = [...document.querySelectorAll('.message [aria-label="Tag this message"]')].at(-1);
    const viewport = document.querySelector('.messages'), composer = document.querySelector('.composer-input').getBoundingClientRect();
    const tag = button.getBoundingClientRect();
    viewport.scrollTop += tag.y + tag.height / 2 - (composer.y + composer.height / 2);
    button.focus({ preventScroll: true }); window.occludedTag = button;
  })()`);
  assert.equal(await evaluate(`(() => {
    const tag = window.occludedTag.getBoundingClientRect(), x = tag.x + tag.width / 2, y = tag.y + tag.height / 2;
    return !!document.elementFromPoint(x, y)?.closest('.composer');
  })()`), true, 'the composer intercepts hits over an underlying visible Tag');
  await evaluate(`window.occludedTag.blur()`);
  console.log('PASS: compact Tag buttons remain reachable inside message hover areas; assistant tags align with text and the composer covers underlying tags.');
  // Tags are attachment chips in the existing editor, never a second composer or pasted source text.
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await mentionDraft('Explain this older message');
  await until(() => evaluate(`document.querySelector('.composer-editor').dataset.draft === 'Explain this older message'`));
  const tagButton = `document.querySelector('[data-message-id="01900000-0000-7000-8000-000000000001:user"] [aria-label="Tag this message"]')`;
  const agentTagButton = `document.querySelector('[data-message-id="01900000-0000-7000-8000-000000000001:reply"] [aria-label="Tag this message"]')`;
  const tagChip = `.composer-editor [data-attachment-kind="message"]`;
  const tagRuntime = connection.view.presence.runtime;
  connection.view.presence.runtime = null; workbench.reconcile();
  await evaluate(`${tagButton}.click()`);
  const tagNotice = text => evaluate(`document.querySelector('.message-tag-error')?.textContent.includes(${JSON.stringify(text)})`);
  await until(() => tagNotice('Waiting for your computer'));
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true);
  const waitingTagShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'message-tag-checking.png'), Buffer.from(waitingTagShot.data, 'base64'));
  connection.view.presence.runtime = tagRuntime; workbench.reconcile();
  await until(() => tagNotice('Update Lucidity'));
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true);
  rejectReplyLookup = true;
  tagRuntime.features.push('message-replies'); workbench.reconcile();
  await until(() => tagNotice('Connection interrupted'));
  connection.view.presence.daemonConnected = false;
  connection.view.presence.runtime = null; workbench.reconcile();
  await until(() => tagNotice('Reconnect to your computer'));
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true);
  assert.equal(await evaluate(`!!document.querySelector('${tagChip}')`), true);
  rejectReplyLookup = false;
  connection.view.presence.daemonConnected = true;
  connection.view.presence.runtime = tagRuntime; workbench.reconcile();
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference') && !document.querySelector('.send-button').disabled`));
  const recoveredTagShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'message-tag-reconnected.png'), Buffer.from(recoveredTagShot.data, 'base64'));
  assert.equal((await measure()).draft, 'Explain this older message');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-editor').length`), 1);
  assert.equal(await evaluate(`!!document.querySelector('.inline-reply')`), false);
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.composer-editor')`), true);
  await evaluate(`(() => { const node = document.querySelector('.composer-message-tag').parentElement, parent = node.parentNode;
    window.getSelection().collapse(parent, [...parent.childNodes].indexOf(node) + 1); })()`);
  await quickOpenKey('Backspace', 'Backspace', 8);
  await until(() => evaluate(`!document.querySelector('${tagChip}')`));
  assert.equal((await measure()).draft, 'Explain this older message', 'keyboard deletion preserves surrounding text');
  await quickOpenKey('z', 'KeyZ', 90, 4);
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference')`));
  const savedTag = await evaluate(`Object.values(JSON.parse(localStorage.getItem('workbench')).messageTags).find(Boolean)`);
  assert.equal(savedTag.source.messageId, '01900000-0000-7000-8000-000000000001');
  assert.equal(savedTag.text, undefined, 'the saved chip contains a reference, not a copied message');
  await evaluate(`document.querySelector('[aria-label="Remove tagged message"]').click()`);
  await until(() => evaluate(`!document.querySelector('${tagChip}')`));
  assert.equal((await measure()).draft, 'Explain this older message', 'removing the chip preserves the typed draft');
  await drop([screenshot]);
  await until(() => evaluate(`!!document.querySelector('.composer-editor [data-attachment-kind="image"]')`));
  const taggedDraft = (await measure()).draft;
  await evaluate(`${tagButton}.click()`);
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference')`));
  assert.equal((await measure()).draft, taggedDraft);
  assert.equal(await evaluate(`document.querySelectorAll('.composer-editor [data-attachment-kind="image"]').length`), 1, 'tagging keeps existing attachments');
  // Replacing a tag leaves one chip, linked to the chosen agent message.
  await evaluate(`${agentTagButton}.click()`);
  await until(() => evaluate(`document.querySelector('${tagChip}')?.textContent === 'Agent message'`));
  assert.equal(await evaluate(`document.querySelectorAll('${tagChip}').length`), 1);
  await evaluate(`${tagButton}.click()`);
  await until(() => evaluate(`document.querySelector('${tagChip}')?.textContent === 'Your message'`));
  replySourceMissing = true;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => evaluate(`[...document.querySelectorAll('.error-toast')].some(e => e.textContent.includes('original message'))`));
  await until(() => evaluate(`!!document.querySelector('${tagChip}') && !document.querySelector('.send-button').disabled`));
  assert.equal((await measure()).draft, taggedDraft, 'failed preflight restores the draft');
  assert.equal(await evaluate(`document.querySelectorAll('.composer-editor [data-attachment-kind="image"]').length`), 1, 'failed preflight restores images');
  replySourceMissing = false;
  const beforeTagSend = sent.length;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => sent.length === beforeTagSend + 1);
  await until(() => evaluate(`!document.querySelector('${tagChip}')`));
  assert.equal(sent.at(-1).prompt, taggedDraft);
  assert.equal(sent.at(-1).replyTo.messageId, '01900000-0000-7000-8000-000000000001');
  assert.equal(sent.at(-1).images.length, 1);
  assert.equal((await measure()).draft, '');
  const sentTag = `[data-message-id="${sent.at(-1).id}:user"] .message-reference`;
  await until(() => evaluate(`!!document.querySelector('${sentTag}')`));
  await evaluate(`document.querySelector('${sentTag}').click()`);
  await until(() => evaluate(`document.querySelector('.message-reference-text')?.textContent === 'Original saved message'`));
  await evaluate(`document.querySelector('dialog[open] [aria-label="Close dialog"]').click()`);
  await mentionDraft('Explain the agent response');
  await evaluate(`${agentTagButton}.click()`);
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference')`));
  const activeTaggedRun = { requestId: '01900000-0000-7000-8000-000000000022', prompt: 'Active tag fixture', terminated: false,
    frames: [{ seq: 1, type: 'queue_state', state: 'running' }] };
  queuedRuns.push(activeTaggedRun); await workbench.refresh();
  await until(() => evaluate(`!!document.querySelector('[aria-label="Stop agent"]')`));
  const beforeTaggedSteer = steers.length, beforeTaggedFollowup = sent.length;
  await evaluate(`document.querySelector('.composer-editor').focus()`);
  await enter(4);
  await until(() => sent.length === beforeTaggedFollowup + 1);
  await until(() => evaluate(`!${agentTagButton}.disabled`));
  assert.equal(steers.length, beforeTaggedSteer, 'tagged messages queue normally instead of losing context through steering');
  assert.equal(sent.at(-1).replyTo.kind, 'reply');
  activeTaggedRun.terminated = true; activeTaggedRun.frames.push({ seq: 2, type: 'done', text: 'Finished.' });
  await workbench.refresh();
  // Missing sources remain removable and cannot silently send an untagged message.
  await mentionDraft('Keep this text');
  replySourceMissing = true;
  await evaluate(`${tagButton}.click()`);
  await until(() => evaluate(`document.querySelector('.message-tag-error')?.textContent.includes('no longer available')`));
  assert.equal(await evaluate(`document.querySelector('.send-button').disabled`), true);
  replySourceMissing = false;
  await evaluate(`document.querySelector('[aria-label="Remove tagged message"]').click()`);
  assert.equal((await measure()).draft, 'Keep this text');
  // Commands do not discard a selected reference; normal sends can still queue it.
  await mentionDraft('!git status');
  await evaluate(`${tagButton}.click()`);
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference')`));
  const beforeTaggedCommand = sent.length;
  await enter();
  await until(() => evaluate(`[...document.querySelectorAll('.error-toast')].some(e => e.textContent.includes('Remove the tagged message'))`));
  assert.equal(sent.length, beforeTaggedCommand);
  assert.equal((await measure()).draft, '!git status');
  assert.equal(await evaluate(`!!document.querySelector('${tagChip}')`), true);
  await evaluate(`document.querySelector('[aria-label="Remove tagged message"]').click()`);
  queuedRuns = queuedRuns.filter(run => run.requestId !== savedImageRequestId);
  queuedRuns.push({ requestId: savedImageRequestId, prompt: 'Can you explain this screenshot?',
    imageCount: 1, imageNames: ['First screenshot.png'], imageOnly: false, terminated: true, frames: [{ seq: 1, type: 'done', text: 'Saved image fixture.' }] });
  await workbench.refresh();
  await mentionDraft('Can we make this clearer?');
  await evaluate(`document.querySelector('[data-message-id="${savedImageRequestId}:user"] [aria-label="Tag this message"]').click()`);
  await until(() => evaluate(`!!document.querySelector('${tagChip} .message-reference')`));
  assert.equal(await evaluate(`document.querySelector('${tagChip} img')`), null, 'the composer shows a chip, not the original image or text');
  const beforeTaggedImageReads = imageReads;
  const originalMessage = 'dialog[open]:has(.message-reference-text)';
  const taggedImageChip = `${originalMessage} .message-image-open`;
  await evaluate(`document.querySelector('${tagChip} .message-reference').click()`);
  await until(() => evaluate(`!!document.querySelector('${taggedImageChip}:not(:disabled)')`));
  assert.equal(imageReads, beforeTaggedImageReads, 'opening the original message does not fetch its image');
  await evaluate(`document.querySelector('${taggedImageChip}').click()`);
  await until(() => evaluate(`(() => {
    const image = document.querySelector('.chat-image-modal img');
    return image?.complete && image.naturalWidth > 0 && image.src === ${JSON.stringify(savedImageSource)};
  })()`));
  assert.equal(imageReads, beforeTaggedImageReads + 1);
  await evaluate(`document.querySelector('.chat-image-modal [aria-label="Close dialog"]').click()`);
  await until(() => evaluate(`!document.querySelector('.chat-image-modal') && !!document.querySelector('${originalMessage} .message-image-thumbnail')`));
  await evaluate(`document.querySelector('${originalMessage} [aria-label="Close dialog"]').click()`);
  await until(() => evaluate(`!document.querySelector('${originalMessage}')`));
  await evaluate(`document.querySelectorAll('.error-toast .notice-dismiss').forEach(button => button.click())`);
  await until(() => evaluate(`!document.querySelector('.error-toast')`));
  await evaluate(`(() => {
    const users = [...document.querySelectorAll('.message.user [aria-label="Tag this message"]')];
    users.at(-1)?.focus({ preventScroll: true });
  })()`);
  const replyTagPoint = await evaluate(`(() => {
    const button = [...document.querySelectorAll('.message.assistant [aria-label="Tag this message"]')].at(-1);
    button.scrollIntoView({ block: 'center' });
    const b = button.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...replyTagPoint });
  const tagShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'message-tag.png'), Buffer.from(tagShot.data, 'base64'));
  console.log('PASS: message tags use attachment chips in the main editor, preserve drafts/images, recover failed sends, reject commands and missing sources, and preview original images.');
  await evaluate(`document.querySelector('[aria-label="Remove tagged message"]').click()`);
  connection.view.presence.runtime = { ...connection.view.presence.runtime,
    features: [...(connection.view.presence.runtime?.features ?? []), 'file-attachments'] };
  workbench.reconcile();
  await workbench.refresh();
  await evaluate(`document.querySelector('[aria-label="Remove tagged message"]')?.click()`);
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await call('Input.insertText', { text: pasted });
  await until(async () => (await measure()).draft === pasted);
  await until(async () => !(await measure()).disabled).catch(async error => {
    console.error('Long send readiness', workbench.snapshot.workspaces.map(({ id, canSend, writable, composerNotice }) => ({ id, canSend, writable, composerNotice })),
      await evaluate(`({tag: document.querySelector('.composer-message-tag')?.textContent, readonly: document.querySelector('.composer-editor').getAttribute('aria-readonly'), buttons: [...document.querySelectorAll('.composer button')].map(b => ({label:b.getAttribute('aria-label'), disabled:b.disabled}))})`));
    throw error;
  });
  const beforeLongSend = sent.length;
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => sent.length > beforeLongSend).catch(async error => {
    const { draft, ...state } = await measure();
    console.error('Large text send state:', { ...state, draftLength: draft.length }, await evaluate(`[...document.querySelectorAll('.error-toast')].map(node => node.textContent)`));
    throw error;
  });
  assert.equal(Buffer.from(sent.at(-1).files[0].dataBase64, 'base64').toString('utf8'), pasted);
  assert.ok(sent.at(-1).prompt.length < 8000);
  await until(async () => (await measure()).draft === '');
  const pastedMessage = `[data-message-id="${sent.at(-1).id}:user"]`;
  await until(() => evaluate(`Boolean(document.querySelector('${pastedMessage}'))`));
  await evaluate(`document.querySelector('${pastedMessage}').scrollIntoView({ block: 'center' })`);
  await until(() => evaluate(`document.querySelector('${pastedMessage} .message-preview:not(.message-measure)')?.textContent.startsWith('Pasted line')`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${pastedMessage} .message-preview')).webkitLineClamp`), '10');
  assert.equal(await evaluate(`document.querySelector('${pastedMessage} .message-document')`), null);
  assert.equal(await evaluate(`document.querySelector('${pastedMessage}').textContent.includes('Please read my full message')`), false);
  await writeFile(path.join(output, 'sent-paste.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await evaluate(`document.querySelector('${pastedMessage} .message-expand').click()`);
  await until(() => evaluate(`document.querySelector('${pastedMessage} .pasted-message-text')?.textContent === ${JSON.stringify(pasted)}`));
  await evaluate(`document.querySelector('${pastedMessage} .message-expand').click()`);
  assert.equal(await evaluate(`document.querySelector('${pastedMessage} .message-expand').getAttribute('aria-expanded')`), 'false');
  const queuedPasteId = '01900000-0000-7000-8000-000000000100';
  savedPastes.set(queuedPasteId, sent.at(-1));
  connection.view.presence.runtime.features.push('pasted-text-previews');
  queuedRuns.push({ requestId: queuedPasteId, prompt: 'Please read the attached files.',
    fileNames: sent.at(-1).files.map(file => file.name), terminated: false,
    frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] });
  await workbench.refresh();
  await until(() => evaluate(`document.querySelector('.queued-pasted-text')?.textContent.startsWith('Pasted line')`));
  const queuedPaste = await evaluate(`(() => { const text = document.querySelector('.queued-pasted-text');
    const row = text.closest('.queue-message'); return { text: row.textContent,
      clamp: getComputedStyle(row.querySelector('.queue-message-preview')).webkitLineClamp,
      files: row.querySelectorAll('.queue-attachments').length }; })()`);
  assert.equal(queuedPaste.clamp, '2');
  assert.equal(queuedPaste.files, 0);
  assert.ok(!queuedPaste.text.includes('Please read the attached files.'));
  assert.ok(!queuedPaste.text.includes('Pasted text ('));
  await writeFile(path.join(output, 'queued-paste.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  queuedRuns = queuedRuns.filter(run => run.requestId !== queuedPasteId);
  receive({ type: 'frame', frame: { requestId: queuedPasteId, seq: 2, type: 'cancelled', queueAction: 'cancel' } });
  await workbench.refresh();
  console.log('PASS: large paste preview, expand/collapse, deletion/undo and full UTF-8 delivery through file attachments.');
  await checkStopControl();

  connection.view.presence.runtime = { ...connection.view.presence.runtime,
    features: [...(connection.view.presence.runtime?.features ?? []), 'file-upload', 'file-attachments'] };
  workbench.reconcile(); await workbench.refresh();
  await evaluate(`document.querySelector('.composer-editor').focus(); window.getSelection().selectAllChildren(document.querySelector('.composer-editor'))`);
  await call('Input.insertText', { text: 'Review this presentation' });
  const presentation = path.join(output, 'All Model PCB & Meter Detail.ppt');
  await writeFile(presentation, Buffer.alloc(11 * 1024 * 1024, 0x61));
  rejectUpload = true;
  const beforeDocument = sent.length;
  await drop([presentation]);
  const fileChip = () => evaluate(`document.querySelector('.composer-editor [data-attachment-kind="file"]')?.textContent.includes('All Model PCB')`);
  await until(fileChip);
  await until(async () => !(await measure()).disabled);
  await until(() => evaluate(`document.body.textContent.includes('Connection dropped during the upload. Your message was not sent.')`));
  const documentDraft = (await measure()).draft;
  assert.equal(documentDraft.trim(), 'Review this presentation');
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(async () => (await measure()).draft === '');
  await until(async () => (await measure()).draft === documentDraft && await fileChip());
  assert.equal(sent.length, beforeDocument, 'a failed upload restores the draft and never dispatches it');
  rejectUpload = false;
  await until(async () => !(await measure()).disabled);
  await evaluate(`document.querySelector('.send-button').click()`);
  await until(() => sent.length > beforeDocument);
  const documentRequest = sent.at(-1);
  assert.equal(documentRequest.files, undefined, 'large document bytes never enter the chat request');
  assert.equal(documentRequest.uploadedFiles?.length, 1);
  const [documentMetadata] = await uploadedFiles.metadata(documentRequest.uploadedFiles);
  assert.equal(documentMetadata.size, 11 * 1024 * 1024);
  assert.equal(documentMetadata.name, path.basename(presentation));
  assert.ok(JSON.stringify(documentRequest).length < 2000);
  await until(async () => (await measure()).draft === '');
  assert.equal(await evaluate(`document.querySelector('.composer-editor [data-attachment-kind="file"]')`), null);
  console.log('PASS: a failed 11 MB document upload keeps the file and text in the composer, then Send retries and sends a small verified reference.');

  const beforeDoctor = sent.length;
  let repair;
  let phase = 'preparing';
  connection.ensureCapability = request => { repair = request; };
  connection.doctorProgress = () => ({ ...repair, phase });
  await mentionDraft('!git status');
  await until(async () => !(await measure()).disabled);
  await enter();
  await until(() => !!repair);
  await until(() => evaluate(`document.querySelector('.message-delivery')?.textContent.includes('Preparing your computer to run this command')`));
  phase = 'waiting_for_work'; workbench.reconcile();
  await until(() => evaluate(`document.querySelector('.message-delivery')?.textContent.includes('Waiting for current work to finish')`));
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  await until(() => evaluate(`document.querySelector('.message-delivery')?.textContent.includes('Waiting for Fixture computer to reconnect')`));
  assert.equal(sent.length, beforeDoctor, 'capability recovery never submits the command to a model');
  assert.equal(await evaluate(`document.querySelector('.composer-editor').dataset.draft`), '', 'the saved command clears the composer');
  assert.equal(await evaluate(`Boolean(document.querySelector('.message-delivery button'))`), false, 'routine recovery needs no manual retry');
  console.log('PASS: !command is retained in chat with preparing, active-work and offline recovery progress; no model submission or retry prompt.');
  connection.view.presence.daemonConnected = true;
  connection.view.presence.runtime.features.push('workspace-folders'); workbench.reconcile();
  await evaluate(`document.querySelector('[aria-label="Toggle files · ⌘⌥B"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.explorer-sidebar')`));
  await evaluate(`[...document.querySelectorAll('.explorer-heading button')].find(b=>b.textContent.includes('Files')).click()`);
  await until(() => evaluate(`!!document.querySelector('.tree-row')`));
  assert.equal(await evaluate(`document.querySelectorAll('.explorer-sidebar input').length`), 1, 'one search field');
  await evaluate(`document.activeElement.blur()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await until(() => evaluate(`getComputedStyle(document.querySelector('.explorer-create-actions')).opacity === '0'`));
  for (const selector of ['.explorer-heading', '.file-list', '.git-status-footer']) {
    const point = await evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+10,y:r.y+10}})()`);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await until(() => evaluate(`getComputedStyle(document.querySelector('.explorer-create-actions')).opacity === '1'`));
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await until(() => evaluate(`getComputedStyle(document.querySelector('.explorer-create-actions')).opacity === '0'`));
  }
  await evaluate(`[...document.querySelectorAll('.explorer-heading button')].find(b=>b.textContent.includes('Changes')).click()`);
  assert.equal(await evaluate(`!!document.querySelector('.explorer-create-actions')`), false, 'creation actions belong to Files');
  await evaluate(`[...document.querySelectorAll('.explorer-heading button')].find(b=>b.textContent.includes('Files')).click()`);
  await evaluate(`document.querySelector('[aria-label="New folder"]').focus()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await until(() => evaluate(`getComputedStyle(document.querySelector('.explorer-create-actions')).opacity === '1'`));
  await evaluate(`document.querySelector('[aria-label="New folder"]').click()`);
  await until(() => evaluate(`!!document.querySelector('dialog[open] input')`));
  assert.equal(await evaluate(`document.activeElement === document.querySelector('dialog[open] input')`), true);
  await call('Input.insertText', { text: 'empty/nested' });
  assert.equal(await evaluate(`document.querySelector('dialog[open] input').value`), 'empty/nested');
  await evaluate(`document.querySelector('dialog[open] form').requestSubmit()`);
  await until(() => createdFolders.length === 1);
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  await until(() => evaluate(`[...document.querySelectorAll('.tree-row.folder')].some(b=>b.textContent==='empty')`));
  await evaluate(`[...document.querySelectorAll('.tree-row.folder')].find(b=>b.textContent==='empty').click()`);
  await until(() => evaluate(`[...document.querySelectorAll('.tree-row.folder')].some(b=>b.textContent==='nested')`));
  assert.equal(await evaluate(`!!document.querySelector('.explorer-actions')`), false, 'no duplicate toolbar');
  assert.equal(await evaluate(`document.querySelector('.git-status-detail').textContent`), 'Unknown', 'older computers never imply zero outgoing commits');
  await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.sidebar')`));
  fixtureChanges = { ...fixtureChanges, branch: 'feature/long-branch-for-sidebar-layout', upstream: 'origin/main', ahead: 3, behind: 2 };
  const readsBeforeRefresh = gitReads;
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`!!document.querySelector('[aria-label="3 unpushed commits"]') && !!document.querySelector('[aria-label="2 incoming commits"]')`));
  assert.ok(gitReads > readsBeforeRefresh, 'returning to the app rereads Git status');
  await until(() => evaluate(`document.querySelector('.workspace-row.selected .main-branch')?.textContent === 'feature/long-branch-for-sidebar-layout'`));
  assert.ok(await evaluate(`document.querySelector('.workspace-row.selected .workspace-select').getAttribute('aria-label').includes('branch feature/long-branch-for-sidebar-layout')`));
  assert.equal(await evaluate(`document.querySelector('.git-status-footer button')`), null, 'status footer has no misleading sync action');
  for (const width of [230, 440]) {
    await evaluate(`document.querySelector('.explorer-sidebar').style.width='${width}px'`);
    assert.equal(await evaluate(`(() => {const panel=document.querySelector('.explorer-sidebar');const footer=panel.querySelector('.git-status-footer');return panel.scrollWidth<=panel.clientWidth && footer.scrollWidth<=footer.clientWidth})()`), true, 'footer fits narrow and wide sidebars');
  }
  fixtureChanges = { branch: 'main', head: 'fixture', files: [], upstream: null };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelector('.git-status-detail')?.textContent==='No upstream'`));
  await until(() => evaluate(`document.querySelector('.workspace-row.selected .main-branch')?.textContent === 'main'`));
  await evaluate(`document.querySelector('[aria-label^="Toggle worktrees"]').click()`);
  assert.equal(await evaluate(`!!document.querySelector('.git-status-counts')`), false);
  fixtureChanges = { ...fixtureChanges, upstream: 'origin/main', ahead: 3, behind: 2 };
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`!!document.querySelector('.git-status-counts')`));
  gitFailure = true;
  await evaluate(`[...document.querySelectorAll('.explorer-heading button')].find(b=>b.textContent.includes('Changes')).click(); document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`!![...document.querySelectorAll('.sidebar-empty button')].find(b=>b.textContent==='Retry')`));
  gitFailure = false;
  await evaluate(`[...document.querySelectorAll('.sidebar-empty button')].find(b=>b.textContent==='Retry').click()`);
  await until(() => evaluate(`!document.querySelector('.sidebar-empty button') && !!document.querySelector('.git-status-counts')`));
  await evaluate(`[...document.querySelectorAll('.explorer-heading button')].find(b=>b.textContent.includes('Files')).click()`);
  await evaluate(`document.querySelector('.explorer-sidebar').style.width='320px'; document.activeElement.blur()`);
  const hoverBounds = await evaluate(`(() => {const r=document.querySelector('.explorer-filter').getBoundingClientRect();return {x:r.x+10,y:r.y+10}})()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hoverBounds });
  await until(() => evaluate(`getComputedStyle(document.querySelector('.explorer-create-actions')).opacity === '1'`));
  await evaluate(`document.querySelectorAll('.error-toast .notice-dismiss').forEach(button => button.click())`);
  await until(() => evaluate(`!document.querySelector('.error-toast')`));
  const clip = await evaluate(`(() => {const r=document.querySelector('.explorer-sidebar').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
  const panelShot = await call('Page.captureScreenshot', { format: 'png', clip });
  await writeFile(path.join(output, 'explorer-panel.png'), Buffer.from(panelShot.data, 'base64'));
  const clickLink = async label => {
    await evaluate(`[...document.querySelectorAll('.message a')].find(a => a.textContent === ${JSON.stringify(label)}).click()`);
  };
  await clickLink('attachments');
  await until(() => openedLinks.length === 1);
  assert.equal(openedLinks[0], 'https://example.test/attachments');
  for (const label of ['File citation', 'Relative citation', 'File URL']) {
    await clickLink(label);
    await until(() => evaluate(`!!document.querySelector('.file-tab.active[title="src/index.ts"]')`));
    await until(() => citationReads.includes('src/index.ts'));
    assert.equal(await evaluate(`!!document.querySelector('.error-toast')`), false);
    await evaluate(`document.querySelector('[aria-label="Close src/index.ts"]').click()`);
    await until(() => evaluate(`!document.querySelector('.file-tab[title="src/index.ts"]')`));
  }
  assert.equal(openedLinks.length, 1, 'file citations never reach the system browser');
  await clickLink('Other worktree');
  await until(() => evaluate(`document.querySelector('.notification-stack .error-toast')?.textContent.includes('outside the current worktree')`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.notification-stack .error-toast')).borderTopColor`), 'rgb(230, 185, 74)');
  for (const width of [230, 440]) {
    await evaluate(`document.querySelector('.explorer-sidebar').style.width='${width}px'; document.querySelector('.workbench').style.setProperty('--explorer-width', '${width}px')`);
    assert.equal(await evaluate(`(() => {const n=document.querySelector('.error-toast'), s=getComputedStyle(n), r=n.getBoundingClientRect(), p=n.parentElement.getBoundingClientRect(); return r.left>=p.left && r.right<=p.right && n.scrollWidth<=n.clientWidth && s.borderRadius==='2px' && s.boxShadow==='none';})()`), true);
    assert.equal(await evaluate(`document.querySelector('.notification-stack').getBoundingClientRect().width`), width - 24);
  }
  await evaluate(`document.querySelector('.explorer-sidebar').style.width='320px'; document.querySelector('.workbench').style.setProperty('--explorer-width', '320px')`);
  const noticeClip = await evaluate(`(() => {const r=document.querySelector('.explorer-sidebar').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
  const noticeShot = await call('Page.captureScreenshot', { format: 'png', clip: noticeClip });
  await writeFile(path.join(output, 'link-notice.png'), Buffer.from(noticeShot.data, 'base64'));
  await evaluate(`document.querySelector('[aria-label="Toggle files · ⌘⌥B"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.notification-stack .error-toast')`));
  assert.equal(await evaluate(`document.querySelector('.notification-stack').getBoundingClientRect().width`), 360, 'closed sidebar uses the fixed fallback width');
  await evaluate(`document.querySelector('[aria-label="Dismiss message"]').click()`);
  await until(() => evaluate(`!document.querySelector('.error-toast')`));
  console.log('PASS: web and file citations route separately; boxy notices fit the shared stack and remain dismissible when the sidebar is hidden.');
  // Discovery is on demand and remains separate from model inference.
  assert.equal(mcpRequests.length, 0);
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => evaluate(`document.querySelector('.composer-mcp-empty')?.textContent.includes('Update Lucidity')`));
  assert.equal(mcpRequests.length, 0, 'older computers are not sent unsupported requests');
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!document.querySelector('.composer-mcp-popover')`));
  connection.view.presence.runtime.features.push('mcp-status'); workbench.reconcile();
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => mcpRequests.length === 1);
  await until(() => evaluate(`!!document.querySelector('.composer-mcp-trigger canvas')`));
  assert.equal(await evaluate(`document.querySelector('.composer-mcp-trigger canvas').getBoundingClientRect().width`), 20);
  assert.equal(mcpRequests[0].request.context.repoId, 'fixture/repo');
  assert.equal(await evaluate(`!!document.querySelector('.composer-mcp-popover')`), false, 'initial check stays in the connector button');
  assert.equal(await evaluate(`document.querySelector('.composer-mcp-trigger').getAttribute('aria-busy')`), 'true');
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!document.querySelector('.composer-mcp-trigger canvas')`));
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.composer-mcp-trigger canvas')`));
  assert.equal(mcpRequests.length, 1, 'reopening during discovery shares the pending request');
  const loadingShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'mcp-loading.png'), Buffer.from(loadingShot.data, 'base64'));
  mcpRequests[0].resolve([{ name: 'Figma', status: 'needs-auth' }, { name: 'Lucidity', status: 'connected', toolCount: 48 }, { name: 'Offline server', status: 'failed' }, { name: 'Docs', status: 'connected', toolCount: 8 }]);
  await until(() => evaluate(`document.querySelector('.composer-mcp-content')?.textContent.includes('48 tools')`));
  assert.equal(await evaluate(`document.querySelectorAll('.composer-mcp-status.connected').length`), 2);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.composer-mcp-name'), item => item.textContent)`), ['Lucidity', 'Docs', 'Figma', 'Offline server']);
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.composer-mcp-popover')`), true, 'results receive dialog focus');
  assert.equal(await evaluate(`!!document.querySelector('.composer-mcp-trigger canvas')`), false);
  const readyShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'mcp-ready.png'), Buffer.from(readyShot.data, 'base64'));
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!document.querySelector('.composer-mcp-popover') && document.activeElement===document.querySelector('[aria-label="MCP connections"]')`));
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => evaluate(`document.querySelector('.composer-mcp-content')?.textContent.includes('48 tools')`));
  assert.equal(mcpRequests.length, 1, 'reopening a fresh inventory avoids another request');
  assert.equal(await evaluate(`!!document.querySelector('.composer-mcp-loading')`), false);
  await evaluate(`document.querySelector('[aria-label="Refresh MCP connections"]').click()`);
  await until(() => mcpRequests.length === 2);
  await until(() => evaluate(`!!document.querySelector('.mcp-refresh-spinner')`));
  assert.equal(await evaluate(`document.querySelector('.composer-mcp-content').textContent.includes('48 tools')`), true);
  assert.equal(await evaluate(`!!document.querySelector('.composer-mcp-loading')`), false, 'background refresh never replaces the cached list');
  const refreshingClip = await evaluate(`(() => {const r=document.querySelector('.composer-mcp-popover').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
  const refreshingShot = await call('Page.captureScreenshot', { format: 'png', clip: refreshingClip });
  await writeFile(path.join(output, 'mcp-refreshing.png'), Buffer.from(refreshingShot.data, 'base64'));
  await quickOpenKey('Escape', 'Escape', 27);
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.mcp-refresh-spinner')`));
  assert.equal(mcpRequests.length, 2, 'reopening shares the pending refresh');
  mcpRequests[1].reject(Error('Could not check MCP connections. Try again.'));
  await until(() => evaluate(`document.querySelector('.composer-mcp-empty')?.textContent.includes('Showing the last checked')`));
  assert.equal(await evaluate(`document.querySelector('.composer-mcp-content').textContent.includes('48 tools')`), true);
  assert.equal(await evaluate(`!!document.querySelector('.mcp-refresh-spinner')`), false);
  await evaluate(`document.querySelector('[aria-label="Refresh MCP connections"]').click()`);
  await until(() => mcpRequests.length === 3);
  mcpRequests[2].resolve([]);
  await until(() => evaluate(`document.querySelector('.composer-mcp-empty')?.textContent==='No MCP servers found.'`));
  await quickOpenKey('Escape', 'Escape', 27);
  await evaluate(`document.querySelector('[aria-label="MCP connections"]').click()`);
  await until(() => evaluate(`document.querySelector('.composer-mcp-empty')?.textContent==='No MCP servers found.'`));
  assert.equal(mcpRequests.length, 3, 'successful empty inventories survive reopening');
  await evaluate(`document.querySelector('[aria-label="Refresh MCP connections"]').click()`);
  await until(() => mcpRequests.length === 4);
  connection.view.presence.daemonConnected = false; workbench.reconcile();
  await until(() => evaluate(`document.querySelector('.composer-mcp-empty')?.textContent.includes('Reconnect')`));
  connection.view.presence.daemonConnected = true; workbench.reconcile();
  await until(() => mcpRequests.length === 5);
  mcpRequests[3].resolve([{ name: 'Stale server', status: 'connected', toolCount: 999 }]);
  mcpRequests[4].resolve([{ name: 'Reconnected server', status: 'connected', toolCount: 12 }]);
  await until(() => evaluate(`document.querySelector('.composer-mcp-content')?.textContent.includes('Reconnected server')`));
  assert.equal(await evaluate(`document.querySelector('.composer-mcp-content').textContent.includes('Stale server')`), false);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 5, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', clickCount: 1 });
  await until(() => evaluate(`!document.querySelector('.composer-mcp-popover')`));
  console.log('PASS: MCP button loading, connected-first sorting, cancel/reopen while pending, cached reopening, small refresh spinner, pending deduplication, retained error data, empty results, reconnect isolation and dismissal.');
  const usageButton = `document.querySelector('[aria-label="Check usage"]')`;
  const usageDialog = `document.querySelector('[role="dialog"][aria-label="Usage"]')`;
  const usageContent = '.composer-usage-content';
  const usageText = text => evaluate(`document.querySelector('${usageContent}')?.textContent.includes(${JSON.stringify(text)})`);
  const usageShot = async name => {
    const capture = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(output, `usage-${name}.png`), Buffer.from(capture.data, 'base64'));
  };
  assert.equal(usageRequests.length, 0, 'closed Usage makes no room reads');
  await evaluate(`${usageButton}.click()`);
  await until(() => usageText('Update Lucidity on your computer'));
  assert.equal(usageRequests.length, 0);
  await quickOpenKey('Escape', 'Escape', 27);
  connection.view.presence.runtime.features.push('usage');
  connection.view.presence.readOnly = true;
  workbench.reconcile();
  await evaluate(`${usageButton}.focus(); ${usageButton}.click()`);
  await until(() => usageRequests.length === 2);
  assert.deepEqual(usageRequests.map(r => r.provider), ['claude', 'codex']);
  assert.equal(await evaluate(`${usageButton}.querySelector('canvas').getBoundingClientRect().width`), 20);
  assert.equal(await evaluate(`Boolean(${usageDialog})`), false);
  await usageShot('loading');
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!${usageButton}.querySelector('canvas') && document.activeElement === ${usageButton}`));
  await evaluate(`${usageButton}.click()`);
  const windowReading = (label, usedPercent, windowMinutes, resetsIn) => ({
    id: label, label, usedPercent, windowMinutes, resetsAt: new Date(Date.now() + resetsIn).toISOString(),
  });
  usageRequests[0].resolve([
    windowReading('5 hours', 22, 300, 3_600_000),
    windowReading('Weekly', 47, 10080, 86_400_000),
  ]);
  await until(() => usageText('47% used'));
  assert.equal(await usageText('Checking usage…'), true, 'Claude can arrive while Codex is pending');
  usageRequests[1].resolve([
    windowReading('5 hours', 0.4, 300, 7_200_000),
    windowReading('Weekly', 99, 10080, -3_600_000),
  ]);
  await until(() => usageText('<1% used'));
  assert.equal(await usageText('Waiting for the new period'), true);
  assert.equal(await usageText('99% used'), false);
  assert.equal(await evaluate(`document.activeElement === ${usageDialog}`), true);
  await usageShot('ready');
  await call('Emulation.setDeviceMetricsOverride', { width: 620, height: 461, deviceScaleFactor: 1.3, mobile: false });
  // The viewport can change before the popover's resize listener has committed its new position.
  await until(() => evaluate(`(() => {
    const panel = ${usageDialog}.getBoundingClientRect();
    const button = ${usageButton}.getBoundingClientRect();
    return innerWidth === 620 && panel.x >= 12 && panel.right <= innerWidth - 12
      && panel.y >= 12 && panel.bottom < button.top;
  })()`));
  await usageShot('narrow');
  await quickOpenKey('Tab', 'Tab', 9);
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Refresh usage');
  await quickOpenKey('Escape', 'Escape', 27);
  await until(() => evaluate(`!${usageDialog} && document.activeElement === ${usageButton}`));
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`${usageButton}.click()`);
  await until(() => usageText('47% used'));
  assert.equal(usageRequests.length, 2, 'reopening serves fresh readings from the same computer');
  await evaluate(`document.querySelector('[aria-label="Refresh usage"]').click()`);
  await until(() => usageRequests.length === 4);
  await until(() => usageText('Refreshing'));
  assert.equal(await usageText('47% used'), true);
  usageRequests[2].reject(Error('Fixture usage unavailable'));
  usageRequests[3].resolve([]);
  await until(() => usageText('Couldn’t refresh'));
  await until(() => usageText('No usage windows reported.'));
  assert.equal(await usageText('47% used'), true);
  await usageShot('refresh-failed');
  connection.view.presence.daemonConnected = false;
  workbench.reconcile();
  await until(() => usageText('Computer offline'));
  assert.equal(await usageText('47% used'), true);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Refresh usage"]').getAttribute('aria-disabled')`), 'true');
  await usageShot('offline');
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 5, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', clickCount: 1 });
  await until(() => evaluate(`!${usageDialog}`));
  console.log('PASS: on-demand Claude and Codex usage, partial arrival, reset expiration, refresh and offline readings, narrow layout and keyboard focus.');
  console.log('PASS: branch and outgoing/incoming counts, unknown/no-upstream states, automatic refresh, error retry and narrow footer layout.');
  const explorerShot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(output, 'explorer.png'), Buffer.from(explorerShot.data, 'base64'));
  console.log('PASS: one search field, hover and keyboard creation actions, and nested empty folder creation without opening an editor.');
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ historyReads, results, attachmentLayouts, imageTurns: sent.filter(request => request.images?.length).length, sendVisibleMs }, null, 2));
  console.log('PASS: typed drafts, enabled Send during delayed refresh, focus retention, and stable composer geometry at both viewport sizes.');
  console.log('PASS: Markdown tables, formatted cells, escaped pipes, column alignment, code blocks, and keyboard scrolling without chat overflow.');
  console.log('PASS: native screenshot drops, inline-chip removal, failed-send retention, text/image-only delivery, count/type limits, and resizing.');
  console.log('PASS: inline screenshots share the bounded text area at normal/130% zoom, with keyboard removal and reachable Send.');
  console.log('PASS: idle sends stay in chat through delayed acceptance, history refresh and queued startup receipts without mounting the queue.');
  console.log(`PASS: Enter showed the pending message in ${sendVisibleMs.toFixed(1)}ms while history and acceptance were held; no duplicate send.`);
  }
} catch (error) {
  console.error('Composer regression failed:', error);
  await captureFailure?.().catch(() => {});
  throw error;
} finally {
  hold = false; release?.(); workbench.close(); socket?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await exited;
  }
  for (const response of clients) response.end();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
