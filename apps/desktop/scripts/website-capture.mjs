/** Capture the real desktop renderer using public, synthetic showcase data.
 * Run after `pnpm --filter @lucidity/desktop exec vite build`:
 * cd apps/desktop && node --import tsx scripts/website-capture.mjs
 * No installed app profile, credentials, repositories or network providers are used.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RemoteWorkbench } from '../src/workbench.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dist = path.join(root, 'apps/desktop/dist');
const output = path.join(root, '.claude/design/lucidity-build');
await mkdir(output, { recursive: true });
await mkdir(path.join(root, '.context/website-design'), { recursive: true });
const profile = await mkdtemp(path.join(root, '.context/website-design/capture-'));
const clients = new Set();
const workers = ['A reading list worth keeping', 'Keyboard navigation', 'A quieter home screen'].map((title, i) => ({
  workerId: `01900000-0000-7000-8000-00000000000${i + 1}`, repoId: 'studio/fieldnotes', title,
  brief: '', workspaceId: `showcase-${i}`, conversationId: `showcase:${i}`, state: 'ready',
  createdAt: '2026-12-03T09:00:00Z', updatedAt: '2026-12-03T09:00:00Z',
}));
const prompt = 'Add a reading list to Fieldnotes. Let me save a link, add a short note, and mark it as read. Keep it as quiet as the rest of the app.';
const reply = 'The reading list is ready for review.\n\n### A place for the next good read\n\nSave a link with a title and a short note. Unread items stay at the top; finished reads move to the archive.\n\n- Added the reading list view and a compact save form.\n- Kept the existing typography, spacing and keyboard shortcuts.\n- Added empty, loading and error states.\n\n### Checked\n\nThe save, edit and archive flows pass. Keyboard navigation works from the first field through to the last saved link.\n\nOpen **Changes** to review the implementation.';
const connection = {
  view: { auth: 'signed-in', account: { id: 'showcase', name: 'Alex Morgan', email: 'alex@example.test' }, connected: true,
    presence: { daemonConnected: true, readOnly: false, runtime: { version: '0.3.0', features: ['workspace-io'] }, computer: { id: 'showcase-computer', name: 'Studio Mac' } } },
  subscribe() { return () => {}; },
  client: { watchTurn() {}, unwatchTurn() {}, async request(request) {
    if (request.kind === 'repos') return { kind: 'repos', repos: ['studio/fieldnotes', 'studio/portfolio'].map(id => ({ id, branch: 'main', allowInPlace: true })) };
    if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
    if (request.kind === 'workspaces') {
      if (request.command.action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: '0' }, runs: [
        { requestId: '01900000-0000-7000-8000-000000000010', prompt, terminated: true, frames: [{ seq: 1, type: 'done', text: reply }] },
      ] } };
      if (request.command.action === 'overview') return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status: 'empty' } } };
      return { kind: 'workspaces', snapshot: { workers, openedCheckouts: ['studio/fieldnotes', 'studio/portfolio'] } };
    }
    if (request.kind === 'workspace-io') {
      const action = request.command.operation.action;
      if (action === 'files') return { kind: 'workspace-io', result: { paths: ['src/app.tsx', 'src/components/ReadingList.tsx', 'src/components/SaveLink.tsx', 'src/styles.css', 'package.json', 'README.md'], directories: ['src', 'src/components'], truncated: false } };
      if (action === 'changes') return { kind: 'workspace-io', result: { branch: 'reading-list', head: 'showcase', files: [] } };
      if (action === 'info') return { kind: 'workspace-io', result: { path: '/showcase/fieldnotes', runCommand: '' } };
    }
    if (request.kind === 'models') return { kind: 'models', provider: request.provider, models: [] };
    if (request.kind === 'mcp-status') return { kind: 'mcp-status', provider: request.provider, servers: [] };
    throw Error(`Unexpected showcase request: ${request.kind}`);
  } },
};
const workbench = new RemoteWorkbench(connection, event => {
  for (const response of clients) response.write(`data: ${JSON.stringify(event)}\n\n`);
});
const bridge = `localStorage.setItem('desktop-onboarding:showcase', 'done');
localStorage.setItem('workbench', JSON.stringify({left:true,right:true}));
const listeners = new Set(); new EventSource('/events').onmessage = event => { for (const listener of listeners) listener(JSON.parse(event.data)); };
window.lucidityCode = { platform:'darwin', subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
async request(method,input){const response=await fetch('/bridge',{method:'POST',body:JSON.stringify({method,input})});const result=await response.json();if(!response.ok)throw Error(result.error);return result;} };`;
const server = createServer(async (request, response) => {
  try {
    if (request.url === '/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); clients.add(response); request.on('close', () => clients.delete(response)); return; }
    if (request.url === '/bridge') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, input } = JSON.parse(body);
      const result = method === 'connection' ? connection.view : method === 'listDevices' ? { devices: [], newDevices: [] } : await workbench.call(method, input);
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(result)); return;
    }
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = path.resolve(dist, `.${new URL(request.url, 'http://local').pathname === '/' ? '/index.html' : new URL(request.url, 'http://local').pathname}`);
    if (!file.startsWith(`${dist}${path.sep}`)) throw Error('Invalid path');
    response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] ?? 'application/octet-stream');
    const data = await readFile(file);
    response.end(file.endsWith('/index.html') ? data.toString().replace('</head>', '<script src="/fixture.js"></script></head>') : data);
  } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: String(error) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let child, socket;
const until = async check => { for (let i = 0; i < 200; i++) { const result = await check(); if (result) return result; await new Promise(r => setTimeout(r, 50)); } throw Error('Capture timed out'); };
try {
  workbench.reconcile(); await workbench.refresh();
  const selected = workbench.snapshot.workspaces.find(w => w.workerId === workers[0].workerId);
  await workbench.call('activate', { workspaceId: selected.id });
  child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map(); let next = 0;
  socket.onmessage = ({ data }) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(() => evaluate(`!!document.querySelector('.composer-editor') && document.body.textContent.includes('A place for the next good read')`));
  await evaluate('document.fonts.ready');
  await new Promise(r => setTimeout(r, 700));
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate(`document.body.textContent.includes('Update Lucidity on your paired computer')`), false);
  await writeFile(path.join(output, 'desktop-app.png'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  console.log('Captured real desktop renderer at 2880 × 1800 with synthetic demo content.');
} finally {
  socket?.close(); child?.kill(); server.closeAllConnections(); server.close();
  if (child && child.exitCode === null) await new Promise(r => child.once('exit', r));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}
