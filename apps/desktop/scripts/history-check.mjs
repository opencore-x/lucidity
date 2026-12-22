/** Exercise production Desktop history against a loopback fixture.
 * Set LUCIDITY_HISTORY_FIND=1 to exercise saved search through the same bridge.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as workbenchModule from '../src/workbench.ts';
import { RuntimeStore, conversationKey } from '../../daemon/src/runtimeStore.ts';
import { searchConversation } from '../../daemon/src/coding/conversationSearch.ts';

const { RemoteWorkbench } = workbenchModule.default ?? workbenchModule;
const findMode = process.env.LUCIDITY_HISTORY_FIND === '1';
const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dist = path.resolve(process.argv[3] ?? fileURLToPath(new URL('../dist', import.meta.url)));
const output = path.resolve(process.argv[4] ?? fileURLToPath(new URL('../../../.context/history-check', import.meta.url)));
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'lucidity-history-chrome-'));
const clients = new Set();
const workerId = '01900000-0000-7000-8000-000000000065';
const worker = { workerId, repoId: 'fixture/repo', title: 'Short worktree', state: 'ready', branch: 'fixture/short', path: '/fixture/short',
  workspaceId: workerId, conversationId: JSON.stringify(['code', 'fixture/repo', workerId]),
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const id = index => `01900000-${index.toString(16).padStart(4, '0')}-7000-8000-000000000001`;
const longWorkerId = '01900000-0000-7000-8000-000000000066';
const longWorker = { ...worker, workerId: longWorkerId, title: 'Long worktree', workspaceId: longWorkerId,
  conversationId: JSON.stringify(['code', worker.repoId, longWorkerId]) };
const repoId = 'fixture/repo';
const registryWorkers = findMode ? [worker, longWorker] : [worker];
const searchStore = findMode ? new RuntimeStore(path.join(profile, 'fixture.sqlite')) : undefined;
const archiveKey = workerId => conversationKey({ kind: 'code', repoId, workerId, mode: 'in-place' });
function records(index, workerId) {
  return {
    id: id(index + (workerId === longWorkerId ? 2048 : 0)),
    prompt: `Review synthetic turn ${index}`,
    reply: index === 27 ? `The **archive** marker belongs to ${workerId ? 'the worktree' : 'Main'}.`
      : index === 44 ? 'The archive marker has a second result.'
      : index === 57 ? 'repeat tag first ' + 'a'.repeat(2_000) + ' repeat tag final'
      : [985, 1008, 1009, 1020, 1023].includes(index) ? `cycle marker ${index}`
      : `Turn ${index} checked. The sample still reads clearly.`,
  };
}
for (const workerId of findMode ? [undefined, longWorkerId] : []) {
  for (let index = 0; index < 1025; index++) {
    const { id, prompt, reply } = records(index, workerId);
    searchStore.accept({ id, kind: 'code', senderKind: 'human', mode: workerId ? 'worktree' : 'in-place',
      repoId, workerId, prompt, stream: true });
    searchStore.append(id, { type: 'done', text: reply });
  }
}
let receive, holdOlder, releaseOlder, failOlder = false, headEnd = findMode ? 1025 : 1000;
let searchHold, releaseSearch, clearedThrough, revision = '0', listRevision = 0;
const searches = [];
const variableScans = [];
const waitForCutoff = new Int32Array(new SharedArrayBuffer(4));
const list = () => ({ workers: registryWorkers, openedCheckouts: [repoId], ...(findMode ? {
  scope: { repoIds: [repoId], revision: listRevision }, checkoutRevisions: revision === '0' ? [] : [{ repoId, revision }],
} : {}) });
const heads = [], older = [];
const connection = { view: { auth: 'signed-in', account: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test' },
  connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Fixture computer' },
    ...(findMode ? { runtime: { protocol: 1, features: ['code', 'conversation-search', 'conversation-search-occurrences'], permissions: ['coding'],
      defaults: { chat: 'claude', code: 'claude' }, providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } } } : {}) } },
  subscribe(listener) { receive = listener; return () => {}; },
  client: { watchTurn() {}, unwatchTurn() {}, async request(request, signal) {
    if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: 'fixture/repo', branch: 'main', allowInPlace: true }] };
    if (request.kind === 'getConfig') return { kind: 'config', config: { codeProvider: 'claude', codeModel: 'sonnet', codeEffort: 'medium', allowInPlace: true, repos: [{ id: 'fixture/repo', path: '/fixture/repo' }] } };
    if (request.kind !== 'workspaces') throw new Error(`Unexpected fixture request: ${request.kind}`);
    const command = request.command;
    if (command.action === 'conversation-search') {
      const { workerId, conversationSearch: input } = command;
      const sentRevision = workerId ? '0' : revision;
      assert.equal(command.revision, sentRevision);
      const realRead = searchStore.conversationSearchText;
      const varying = input.query === 'cycle marker' && (input.kind === 'scan' || input.kind === 'scan-newer');
      const cutoff = [7, 13, 4][variableScans.length % 3];
      let read = 0;
      if (varying) searchStore.conversationSearchText = function (...args) {
        if (++read === cutoff) Atomics.wait(waitForCutoff, 0, 0, 13);
        return realRead.apply(this, args);
      };
      let result;
      try {
        result = searchConversation(searchStore, archiveKey(workerId), sentRevision, workerId ? undefined : clearedThrough, input);
      } finally {
        searchStore.conversationSearchText = realRead;
        if (varying) variableScans.push({ input, cutoff, read });
      }
      const record = { input, workerId, bytes: Buffer.byteLength(JSON.stringify(result)), signal };
      searches.push(record);
      // The fixture deliberately ignores cancellation until it sends its held reply.
      if (searchHold === input.query) await new Promise(resolve => { releaseSearch = resolve; });
      return { kind: 'workspaces', snapshot: { workers: [], conversationSearch: result } };
    }
    if (command.action !== 'history') return { kind: 'workspaces', snapshot: list() };
    if (command.before) {
      older.push(command.before);
      if (failOlder) { failOlder = false; throw new Error('Fixture archive unavailable'); }
      if (holdOlder) await new Promise(resolve => { releaseOlder = resolve; });
    } else heads.push(command.workerId ?? 'main');
    const isLong = command.workerId === longWorkerId;
    const offset = isLong ? 2048 : 0;
    const end = command.before ? parseInt(command.before.split('-')[1], 16) - offset : isLong ? 1025 : command.workerId ? 2 : headEnd;
    const start = Math.max(command.workerId === workerId && !command.before ? 1 : 0, end - 10);
    const runs = Array.from({ length: end - start }, (_, i) => {
      const index = start + i;
      const active = !command.workerId && index === (findMode ? 1024 : 999);
      const { id: requestId, prompt, reply } = records(index, command.workerId);
      return { requestId, prompt, terminated: !active,
        frames: active ? [{ seq: 1, type: 'queue_state', state: 'running' }, { seq: 2, type: 'delta', text: 'Checking the fixture.' }]
          : [{ seq: 1, type: 'done', text: reply }] };
    });
    const cleared = !command.workerId && !!clearedThrough;
    return { kind: 'workspaces', snapshot: { workers: registryWorkers, runs: cleared ? [] : runs,
      nextBefore: !cleared && start ? id(start + offset) : undefined,
      ...(command.workerId ? {} : { checkout: { repoId, conversationId: 'main', revision } }) } };
  } },
};
const publish = event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
};
const workbench = new RemoteWorkbench(connection, publish);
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
fixture: try {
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
      control: document.querySelector('.history-page-control')?.textContent, scrollTop: document.querySelector('.messages')?.scrollTop,
      active: document.activeElement?.className, saved: !!document.querySelector('.conversation-find-preview'),
      focusTrace: window.findFocusTrace })`));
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

  if (findMode) {
    const main = workbench.snapshot.workspaces.find(item => !item.workerId);
    const long = workbench.snapshot.workspaces.find(item => item.workerId === longWorkerId);
    const findInput = "document.querySelector('.conversation-find input')";
    const preview = "document.querySelector('.conversation-find-preview')";
    const status = "document.querySelector('.conversation-find-scope')?.textContent";
    const primary = await evaluate("navigator.platform.includes('Mac')") ? 4 : 2;
    const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
      const fields = { key, windowsVirtualKeyCode, modifiers };
      await call('Input.dispatchKeyEvent', { type: 'keyDown', ...fields });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...fields });
    };
    const open = async () => {
      await key('f', 70, primary);
      await until(() => evaluate(`document.activeElement === ${findInput}`));
    };
    const type = async text => {
      await evaluate(`${findInput}.focus(); ${findInput}.select()`);
      await call('Input.insertText', { text });
    };
    const loadedReads = older.length;
    const waitMatch = () => until(() => evaluate(`${status}?.includes('Earlier matches')`));
    await workbench.call('activate', { workspaceId: main.id });
    await until(() => evaluate(`${rows}.length >= 20`));
    const loadedRows = await evaluate(`${rows}.length`);
    const composer = "document.querySelector('.composer-editor')";
    await evaluate(`${composer}.focus()`);
    await call('Input.insertText', { text: 'Keep this draft while finding history' });
    await evaluate(`${scroll}.scrollTop = 500`);
    await until(() => evaluate(`${scroll}.style.overflowAnchor === 'auto'`));
    const origin = await evaluate(`${scroll}.scrollTop`);
    await open();
    assert.equal(searches.length, 0, 'opening Find does not read saved history');
    const heap = async () => {
      await call('HeapProfiler.collectGarbage');
      return (await call('Runtime.getHeapUsage')).usedSize;
    };
    const heapBefore = await heap();
    const startSearch = performance.now();
    await type('archive marker'); await waitMatch();
    const findMs = Math.round(performance.now() - startSearch);
    await key('Enter', 13);
    await until(() => evaluate(`${preview}?.querySelector('mark')?.textContent.toLowerCase() === 'archive marker'`));
    assert.ok(await evaluate(`${preview}.textContent.includes('Review synthetic turn 43')`), 'the match has neighboring turns');
    assert.equal(await evaluate(`${rows}.length`), loadedRows, 'context never expands the loaded transcript');
    assert.ok(await evaluate(`${preview}.querySelectorAll('article').length <= 15`), 'one bounded context is mounted');
    const heapWithContext = await heap();
    assert.equal(older.length, loadedReads, 'Find never walks the ordinary history API');
    assert.ok(await evaluate(`(() => {
      const view = ${preview}, prompt = view.querySelector('.message.user');
      const mark = view.querySelector('mark').getBoundingClientRect();
      const jump = document.querySelector('.chat-jump-anchor');
      return prompt.offsetLeft >= 150 && mark.bottom < document.querySelector('.chat-dock').getBoundingClientRect().top &&
        getComputedStyle(${scroll}).interactivity === 'inert' && (!jump || getComputedStyle(jump).display === 'none');
    })()`), 'saved context uses the conversation gutter and leaves the match above the composer');
    await capture('desktop-find-saved-main');
    receive({ type: 'frame', frame: { requestId: id(1024), seq: 3, type: 'delta', text: ' Streaming during saved Find.' } });
    await until(() => evaluate("document.querySelector('.message-streaming')?.textContent.includes('Streaming during saved Find')"));
    assert.ok(await evaluate(`!!${preview}`), 'live output leaves the saved preview open');
    await key('Enter', 13);
    await until(() => evaluate(`${preview}?.textContent.includes('belongs to Main')`));
    await key('Enter', 13, 8);
    await until(() => evaluate(`${preview}?.textContent.includes('second result')`));
    await key('Escape', 27);
    await until(() => evaluate(`!${preview} && document.activeElement === ${composer}`));
    assert.ok(Math.abs(await evaluate(`${scroll}.scrollTop`) - origin) <= 1, 'Escape restores the starting position');
    assert.equal(await evaluate(`${composer}.dataset.draft`), 'Keep this draft while finding history');

    const markedSuffix = suffix => evaluate(`(() => {
      const mark = ${preview}?.querySelector('mark');
      return mark?.textContent === 'repeat tag' && mark.nextSibling?.textContent.trimStart().startsWith(${JSON.stringify(suffix)});
    })()`);
    await open(); await type('repeat tag'); await waitMatch(); await key('Enter', 13);
    await until(() => markedSuffix('first'));
    await key('Enter', 13);
    await until(() => markedSuffix('final'));
    assert.equal(await evaluate("document.querySelector('.conversation-find-count').textContent"), '2 of 2');
    await capture('desktop-find-later-occurrence');
    await key('Enter', 13);
    await until(() => markedSuffix('first'));
    await key('Enter', 13, 8);
    await until(() => markedSuffix('final'));
    await key('Enter', 13, 8);
    await until(() => markedSuffix('first'));
    await key('Escape', 27);
    await until(() => evaluate(`!${preview} && document.activeElement === ${composer}`));
    assert.equal(older.length, loadedReads);

    const cycleAt = (index, saved) => evaluate(`(() => {
      const hit = ${saved ? `${preview}?.querySelector('mark')?.parentElement` : "[...CSS.highlights.get('lucidity-find-current') ?? []][0]?.startContainer.parentElement"};
      return ${saved ? `!!${preview}` : `!${preview}`} && hit?.textContent === 'cycle marker ${index}';
    })()`);
    await open(); await type('cycle marker'); await waitMatch();
    await until(() => cycleAt(1020, false));
    for (const [modifier, index, saved] of [
      [0, 1023, false], [0, 1009, true], [0, 1008, true], [0, 985, true],
      [0, 1020, false], [0, 1023, false], [0, 1009, true], [0, 1008, true], [0, 985, true],
      [8, 1008, true], [8, 1009, true], [8, 1023, false], [8, 1020, false],
      [8, 985, true], [0, 1020, false], [0, 1023, false], [0, 1009, true],
    ]) {
      await key('Enter', 13, modifier);
      await until(() => cycleAt(index, saved));
    }
    const deadlineBatchSizes = [...new Set(variableScans.filter(scan => scan.cutoff === scan.read).map(scan => scan.read))].sort((a, b) => a - b);
    assert.ok(deadlineBatchSizes.length >= 2, 'the fixture exercises different actual search batch sizes');
    assert.ok(variableScans.some(({ input }) => input.kind === 'scan-newer' && input.after === id(985)),
      'reverse Find resumes at the current turn');
    assert.equal(older.length, loadedReads);
    await key('Escape', 27);
    await until(() => evaluate(`!${preview} && document.activeElement === ${composer}`));

    assert.equal(await evaluate(`window.findFocusTrace = [];
      window.addEventListener('focusin', event => window.findFocusTrace.push(event.target.className), true);
      ${scroll}.focus(); document.activeElement === ${scroll}`), true);
    await open(); await type('archive marker'); await waitMatch(); await key('Enter', 13);
    await until(() => evaluate(`!!${preview}`));
    await key('Escape', 27);
    await until(() => evaluate(`document.activeElement === ${scroll}`));

    await open(); await type('a phrase missing from the fixture');
    await until(() => evaluate(`${status}?.includes('No earlier matches')`));
    await capture('desktop-find-no-matches');

    searchHold = 'archive marker';
    releaseSearch = undefined;
    await type(searchHold);
    await until(() => !!releaseSearch);
    const cancelled = searches.at(-1);
    await type('newer query after cancel');
    await until(() => cancelled.signal.aborted);
    searchHold = undefined; releaseSearch();
    await until(() => evaluate(`${status}?.includes('No earlier matches')`));
    assert.equal(await evaluate(`!!${preview}`), false);

    searchHold = 'archive marker'; releaseSearch = undefined;
    await type(searchHold); await until(() => !!releaseSearch);
    const switched = searches.at(-1);
    await workbench.call('activate', { workspaceId: long.id });
    assert.ok(switched.signal.aborted);
    searchHold = undefined; releaseSearch();
    await until(() => evaluate(`!${findInput} && ${rows}.length === 20`));
    await open(); await type('archive marker'); await waitMatch();
    await key('Enter', 13, 8);
    await until(() => evaluate(`${preview}?.textContent.includes('belongs to the worktree')`));
    await call('Emulation.setDeviceMetricsOverride', { width: 680, height: 720, deviceScaleFactor: 1, mobile: false });
    await capture('desktop-find-saved-worktree');

    connection.view.presence.daemonConnected = false; workbench.reconcile();
    publish({ type: 'connection', connection: connection.view });
    await until(() => evaluate(`!${preview} && ${status}?.includes('Offline')`));
    await capture('desktop-find-offline');
    const beforeReconnect = searches.length;
    connection.view.presence.daemonConnected = true; workbench.reconcile();
    publish({ type: 'connection', connection: connection.view });
    await waitMatch();
    assert.ok(searches.length > beforeReconnect);
    await key('Escape', 27);
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
    await workbench.call('activate', { workspaceId: main.id });
    await until(() => evaluate(`${composer}.dataset.draft === 'Keep this draft while finding history'`));
    await open(); await type('archive marker'); await waitMatch(); await key('Enter', 13);
    await until(() => evaluate(`!!${preview}`));
    searchHold = 'archive marker'; releaseSearch = undefined;
    await type('different before clear'); await type(searchHold); await until(() => !!releaseSearch);
    const cleared = searches.at(-1);
    revision = 'cleared-fixture'; clearedThrough = id(1024); listRevision++;
    receive({ type: 'frame', frame: { kind: 'workspace-update', computerId: 'fixture-computer', snapshot: list() } });
    assert.ok(cleared.signal.aborted, 'clear cancels a read for the previous revision');
    searchHold = undefined; releaseSearch();
    await until(() => evaluate(`!${findInput} && !${preview} && ${rows}.length === 0`));
    assert.equal(await evaluate(`${composer}.dataset.draft`), 'Keep this draft while finding history');

    await workbench.call('activate', { workspaceId: long.id });
    await until(() => evaluate(`${rows}.length === 20`));
    searchHold = 'archive marker'; releaseSearch = undefined;
    await open(); await type(searchHold); await until(() => !!releaseSearch);
    const signedOut = searches.at(-1);
    connection.view.auth = 'signed-out'; workbench.reconcile();
    publish({ type: 'connection', connection: connection.view });
    assert.ok(signedOut.signal.aborted, 'sign-out cancels the active request');
    searchHold = undefined; releaseSearch();
    await until(() => evaluate(`!${findInput} && !${preview} && ${rows}.length === 0`));

    const maxSearchReplyBytes = Math.max(...searches.map(request => request.bytes));
    assert.ok(maxSearchReplyBytes < 100_000, 'search replies stay bounded');
    console.log(JSON.stringify({ searchFixtureTurns: 1025, findMs, rendererRows: loadedRows,
      searchRequests: searches.length, deadlineBatchSizes, maxSearchReplyBytes, heapBefore, heapWithContext,
      extraHistoryRequests: older.length - loadedReads }));
    break fixture;
  }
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
  searchStore?.close();
  await rm(profile, { recursive: true, force: true });
}
