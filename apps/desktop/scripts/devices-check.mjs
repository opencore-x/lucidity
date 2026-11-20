/** Exercise the real Devices settings UI against isolated account fixtures. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/account-devices/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';

import './renderer/styles.css'; import './renderer/settings.css';
const now = new Date().toISOString();
let devices = ['Mac mini', 'iPhone', 'iPad'].map((name, index) => ({ id: String(index), name, kind: ['desktop','phone','tablet'][index], role: index ? 'access' : 'computer', current: index === 1, connected: index === 1, inControl: index === 1, appVersion: '0.18.0', createdAt: now, lastSeenAt: now }));
let newDevices = ['2']; window.deviceWrites = []; window.failDevices = false;
window.lucidityCode = { platform: 'darwin', subscribe(listener) { window.deviceEvent = listener; return () => { window.deviceEvent = undefined; }; }, async request(method, input) {
  if (window.failDevices) throw Error('Offline. Try again.');
  if (method === 'listDevices') return { devices, newDevices };
  window.deviceWrites.push({ method, input });
  if (method === 'renameAccountDevice') devices = devices.map(d => d.id === input.id ? {...d, name: input.name} : d);
  if (method === 'removeAccountDevice') devices = devices.filter(d => d.id !== input.id);
  if (method === 'reviewDevices') newDevices = [];
}};
const { DevicesSettings } = await import('./renderer/DevicesSettings');
createRoot(document.getElementById('root')).render(<main style={{maxWidth: 900, margin: '30px auto', padding: 24}}><h1>Devices</h1><DevicesSettings /></main>);
`;
await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, bundle: true, jsx: 'automatic', outfile: path.join(output, 'fixture.js'), platform: 'browser', format: 'esm', loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file' } });
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<html data-theme="dark"><head><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'); return; }
    const file = path.resolve(output, `.${req.url}`);
    if (!file.startsWith(output + path.sep)) throw Error('Invalid path');
    res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const until = async check => { for (let i = 0; i < 200; i++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 50)); } throw Error('Browser check timed out'); };
let socket;
try {
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0; const pending = new Map();
  socket.onmessage = ({data}) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, {resolve, reject}); socket.send(JSON.stringify({id, method, params})); });
  const evaluate = async expression => { const r = await call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length === 3`));
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /iPad/);
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /This device · In control · Connected/);
  await writeFile(path.join(output, 'devices-desktop.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('[aria-label="Rename iPad"]');
  await until(() => evaluate(`Boolean(document.querySelector('.modal input'))`));
  await evaluate(`(() => {const e=document.querySelector('.modal input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Travel iPad');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await evaluate(`window.failDevices=true;document.querySelector('.modal form').requestSubmit()`);
  await until(() => evaluate(`document.querySelector('.modal [role="alert"]')?.textContent.includes('Offline')`));
  assert.equal(await evaluate(`document.querySelector('.modal input').value`), 'Travel iPad');
  await evaluate(`window.failDevices=false;document.querySelector('.modal form').requestSubmit()`);
  await until(() => evaluate(`!!document.querySelector('[aria-label="Remove Travel iPad"]')`));
  await click('[aria-label="Remove Travel iPad"]');
  await until(() => evaluate(`document.querySelector('.modal')?.textContent.includes('Saved conversations and notes are kept')`));
  assert.equal(await evaluate(`window.deviceWrites.filter(w=>w.method==='removeAccountDevice').length`), 0);
  await evaluate(`[...document.querySelectorAll('.modal button')].find(b=>b.textContent==='Cancel').click()`);
  await until(() => evaluate(`!document.querySelector('.modal')`));
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-list li').length`), 3);
  await click('[aria-label="Remove Travel iPad"]');
  await until(() => evaluate(`!!document.querySelector('.modal .danger-button')`));
  await click('.modal .danger-button');
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length===2`));
  await call('Emulation.setDeviceMetricsOverride', {width: 760, height: 780, deviceScaleFactor: 1, mobile: false});
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false);
  await evaluate(`window.deviceEvent({type:'connection',connection:{auth:'signed-out'}})`);
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length===0`));
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /Sign in to manage/);
  console.log('Devices UI: roster, status, rename failure/retry, removal confirmation/cancel and narrow layout passed.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
