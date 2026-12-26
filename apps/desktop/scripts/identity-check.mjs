/** Exercise real handoff attribution and profile controls with synthetic accounts. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/agent-requests/identity');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css'; import './renderer/agentHandoff.css';
const owner = { id:'019c3705-bee7-7d39-aed8-18bfd0344ae1', name:'Alice Morgan', handle:'alice', avatarUrl:'/missing-avatar.png' };
window.failProfile = false;
window.lucidityCode = { platform:'darwin', subscribe(listener) { window.identityEvent=listener; return ()=>{}; }, async request(method,input) {
  if(window.failProfile) throw Error('Could not load this profile. Try again.');
  return {...owner, bio:'Designer and developer. Working together on Lucidity.'};
}};
const { AgentMessageLabel } = await import('./renderer/AgentMessageLabel');
const { QueuedMessages } = await import('./renderer/QueuedMessages');
const queued = { id:'019c3705-bee7-7d39-aed8-18bfd0344af1', text:'Queued from Worktree51.', agentHandoff:{ sender:'Worktree51', message:'Queued from Worktree51.', owner } };
const workspace = { id:'fixture', name:'Fixture', queue:[queued], writable:true, canEditQueued:true, canSteerQueued:true, canReorderQueue:false };
const noop = async () => {};
createRoot(document.getElementById('root')).render(<main style={{maxWidth:780,margin:'50px auto',padding:24}}>
  <div className="message user agent-handoff" style={{padding:18}}><AgentMessageLabel handoff={{sender:'Worktree49',message:'',owner,kind:'team-request',approvedBy:{...owner,id:'019c3705-bee7-7d39-aed8-18bfd0344ae2',name:'Ben Ortiz',handle:'ben'}}} /><p>I checked the settings flow. The change is ready for your review.</p></div>
  <div className="message user agent-handoff ordinary" style={{padding:18}}><AgentMessageLabel agentOnly handoff={{sender:'Worktree50',message:'',owner}} /><p>An agent wrote this one.</p></div>
  <p style={{margin:'24px 0'}}>I’ll inspect the changes and run the relevant checks.</p>
  <div className="message user agent-handoff" style={{padding:18}}><AgentMessageLabel handoff={{sender:'Main',message:''}} /><p>Older handoff without a recorded account.</p></div>
  <QueuedMessages workspace={workspace} batchMode={false} onAction={noop} onBatchMode={noop} onQueuePaused={noop} />
</main>);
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
  const click = async selector => {
    const point = await evaluate(`(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await call('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1});
    await call('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1});
  };
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`document.querySelectorAll('.agent-handoff-label').length === 4`));
  await until(() => evaluate(`document.querySelector('.person-avatar').textContent === 'AM'`));
  assert.match(await evaluate(`document.querySelector('.agent-handoff-label').textContent`), /Alice Morgan.*Approved by Ben Ortiz/);
  // An ordinary agent handoff in the transcript carries agent metadata only, even with a recorded owner.
  assert.deepEqual(await evaluate(`(() => { const l = document.querySelector('.ordinary .agent-handoff-label'); return [!!l.querySelector('.person-button, .person-avatar'), l.textContent]; })()`),
    [false, 'Agent · Worktree50']);
  // The queue row and its full-message dialog still name the owner.
  const queueOwner = scope => evaluate(`(() => { const l = document.querySelector(${JSON.stringify(scope)} + ' .agent-handoff-label'); return [l.querySelector('.person-button')?.textContent, !!l.querySelector('.person-avatar'), l.querySelector('.agent-handoff-origin').textContent]; })()`);
  // Each avatar falls back to initials only after its own image fails, so wait for that in the scope being checked.
  const ownerFallback = scope => until(() => evaluate(`document.querySelector(${JSON.stringify(scope)} + ' .agent-handoff-label .person-avatar')?.textContent === 'AM'`));
  await ownerFallback('.queue-message');
  assert.deepEqual(await queueOwner('.queue-message'), ['AMAlice Morgan', true, 'Agent · Worktree51']);
  // The row's actions appear on hover, so press the button directly.
  await evaluate(`document.querySelector('[aria-label="View full agent message"]').click()`);
  await until(() => evaluate(`!!document.querySelector('.queued-agent-message .agent-handoff-label')`));
  await ownerFallback('.queued-agent-message');
  assert.deepEqual(await queueOwner('.queued-agent-message'), ['AMAlice Morgan', true, 'Agent · Worktree51']);
  await writeFile(path.join(output, 'queue-owner-desktop.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('[aria-label="Close dialog"]');
  await until(() => evaluate(`!document.querySelector('.queued-agent-message')`));
  await writeFile(path.join(output, 'handoff-desktop.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await evaluate(`window.failProfile=true`);
  await click('.person-button');
  await until(() => evaluate(`document.querySelector('.modal [role="alert"]')?.textContent.includes('Could not load')`));
  await evaluate(`window.failProfile=false`);
  await click('.modal [role="alert"] button');
  await until(() => evaluate(`document.querySelector('.person-bio')?.textContent.includes('Designer')`));
  await writeFile(path.join(output, 'profile-desktop.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  await click('[aria-label="Close dialog"]');
  await until(() => evaluate(`!document.querySelector('.modal')`));
  assert.equal(await evaluate(`document.activeElement.className`), 'person-button');
  await call('Emulation.setDeviceMetricsOverride', {width: 760, height: 780, deviceScaleFactor: 1, mobile: false});
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false);
  await click('.person-button');
  await until(() => evaluate(`!!document.querySelector('.modal')`));
  await evaluate(`window.identityEvent({type:'connection',connection:{auth:'signed-out'}})`);
  await until(() => evaluate(`!document.querySelector('.modal')`));
  console.log('Team-request identity, agent-only transcript handoffs, queue row and dialog owners, avatar fallback, profile failure/retry, focus restoration, sign-out and narrow layout passed.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
