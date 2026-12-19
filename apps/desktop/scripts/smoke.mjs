/** Launch the actual bundle with an isolated profile; never signs into production. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { smokeTimeouts } from './smoke-timeouts.mjs';
const binary = process.argv[2], output = path.resolve(process.argv[3] ?? '.context/desktop-smoke');
if (!binary) throw new Error('Usage: node scripts/smoke.mjs BINARY OUTPUT [--rosetta-release]');
const timeouts = smokeTimeouts(process.argv.slice(4));
await fs.mkdir(output, { recursive: true });
const directory = await fs.mkdtemp(path.join(output, 'profile-'));
// Hidden Windows windows can render DOM/IPC but never resolve a screenshot.
const env = { ...process.env, LUCIDITY_CODE_DATA: directory, LUCIDITY_CODE_TEST_HIDE: process.platform === 'win32' || process.env.LUCIDITY_SMOKE_SHOW === '1' ? '0' : '1' };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(path.resolve(binary), ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (data) => { log += data; }); child.stderr.on('data', (data) => { log += data; });
let failure; child.on('error', (error) => { failure = error; });
const bounded = async (promise, label, milliseconds = timeouts.check) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Desktop acceptance timed out: ${label}`)), milliseconds); })]); }
  finally { clearTimeout(timer); }
};
const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
const until = async (get) => {
  const deadline = Date.now() + timeouts.launch;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    if (child.exitCode !== null) throw new Error(`Desktop exited ${child.exitCode}: ${log}`);
    const value = await get(); if (value) return value; await pause();
  }
  throw new Error(`Desktop acceptance timed out: ${log}`);
};
let socket;
try {
  const port = await until(async () => {
    try { return Number((await fs.readFile(path.join(directory, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch { return null; }
  });
  const page = await until(async () => {
    try { return (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3_000) })).json()).find((entry) => entry.type === 'page' && entry.url.startsWith('lucidity-code://app/')); } catch { return null; }
  });
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await bounded(new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; }), 'DevTools connection');
  const pending = new Map(); let next = 0;
  socket.onmessage = ({ data }) => { const value = JSON.parse(data); const request = pending.get(value.id); if (request) { pending.delete(value.id); value.error ? request.reject(value.error) : request.resolve(value.result); } };
  const call = (method, params = {}) => {
    const id = ++next;
    return bounded(new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); }), method).finally(() => pending.delete(id));
  };
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await until(async () => (await evaluate("document.body?.innerText ?? ''")).includes('Sign in'));
  const result = await evaluate(`(async () => ({ origin: location.origin, require: typeof window.require,
    bridge: typeof window.lucidityCode?.request, connection: await window.lucidityCode.request('connection'),
    unknownMethodRejected: await window.lucidityCode.request('execute-arbitrary-command').then(()=>false,()=>true),
    editorVisible: Boolean(document.querySelector('.workspace-sidebar, .composer')),
    signInGate: Boolean(document.querySelector('.sign-in-screen')),
    workspaces: (await window.lucidityCode.request('snapshot')).workspaces.length }))()`);
  assert.equal(result.origin, 'lucidity-code://app'); assert.equal(result.require, 'undefined');
  assert.equal(result.bridge, 'function'); assert.equal(result.connection.auth, 'signed-out');
  assert.equal(result.signInGate, true); assert.equal(result.editorVisible, false);
  assert.equal(result.unknownMethodRejected, true); assert.equal(result.workspaces, 0);
  const capture = await call('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(output, 'packaged.png'), Buffer.from(capture.data, 'base64'));
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ platform: process.platform, arch: process.arch, binary: path.resolve(binary), ...result }, null, 2));
  socket.send(JSON.stringify({ id: ++next, method: 'Browser.close' }));
  console.log('PASS: packaged renderer, sandbox, scoped IPC, isolated signed-out profile.');
} finally { socket?.close(); child.kill(); await fs.writeFile(path.join(output, 'electron.log'), log); }
