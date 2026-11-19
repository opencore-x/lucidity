/** Exercise real handoff attribution and profile controls with synthetic accounts. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/agent-requests/inbox');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css'; import './renderer/agentHandoff.css';
const owner={id:'019c3705-bee7-7d39-aed8-18bfd0344ae1',name:'Ankit',handle:'ankit',avatarUrl:null};
const sender={id:'019c3705-bee7-7d39-aed8-18bfd0344ae2',name:'Vikas Sharma',handle:'vikas',avatarUrl:null};
const request={id:'019c3705-bee7-7d39-aed8-18bfd0344ae3',destinationId:'019c3705-bee7-7d39-aed8-18bfd0344ae4',sender,recipient:owner,prompt:Array.from({length:16},(_,i)=>i===0?'Please review the sign-in flow and improve the empty states.':'Check '+i+': keep the existing layout and preserve saved drafts.').join('\\n'),status:'pending',repoId:'opencore/lucidity',projectName:'Lucidity',computerId:'mac',createdAt:'2026-11-17T05:00:00.000Z',digest:'a'.repeat(64),target:null};
window.sent=[]; window.attempts=[]; window.failAction=false; window.inboxReads=0;
const setInterval=window.setInterval.bind(window); window.setInterval=(callback,delay,...args)=>{if(delay===15000)window.pollInbox=callback;return setInterval(callback,delay,...args);};
window.lucidityCode={platform:'darwin',subscribe(){return()=>{};},async request(method,input){
if(method==='repositoryInbox'){window.inboxReads++;return {requests:[request],destinations:[{id:'destination',enabled:true,owner:sender,repoId:'opencore/lucidity',projectName:'Lucidity'}],projects:[]};}
if(method==='repositoryRequestAction'){window.attempts.push(input);if(window.failAction)throw Error(input.action==='send'?'Could not send request. Try again.':'Could not save approval. Try again.');window.sent.push(input);if(input.action==='approve')request.status='approved';return;}
return {...sender,bio:'Designer working on Lucidity.'};}};
const {RepositoryInboxDialog}=await import('./renderer/RepositoryRequests');
const root=createRoot(document.getElementById('root'));
window.showQueuedRequest=async()=>{const {QueuedMessages}=await import('./renderer/QueuedMessages');root.render(<div style={{maxWidth:700,margin:30}}><QueuedMessages workspace={{id:'w49',queue:[{id:request.id,text:request.prompt,agentHandoff:{kind:'team-request',owner:sender,approvedBy:owner,sender:sender.name,message:request.prompt},fileNames:['Pasted text (12097 characters).txt']}],writable:true,canEditQueued:true,canSteerQueued:true}} onAction={async()=>{}} onBatchMode={async()=>{}} onQueuePaused={async()=>{}} /></div>);};
root.render(<RepositoryInboxDialog accountId={owner.id} computerId="mac" deliveryReady onClose={()=>{}} workspaces={[{id:'worktree-49',repoId:'opencore/lucidity',workerId:'019c3705-bee7-7d39-aed8-18bfd0344ae5',shortName:'Worktree 49',name:'Sign-in refinements',branch:'feature/sign-in',mode:'worktree',writable:true,conversationRevision:'0',status:'running',queuePaused:true}]} />);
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
    const point = await evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await call('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1});
    await call('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1});
  };
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(()=>evaluate(`document.querySelectorAll('.request-row').length === 1`));
  await writeFile(path.join(output,'inbox-desktop.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.request-row');
  await until(()=>evaluate(`!!document.querySelector('.request-approval')`));
  assert.equal(await evaluate(`document.querySelector('.request-approval .primary-button').disabled`),true);
  await evaluate(`(()=>{const s=document.querySelector('.request-approval select');s.value='worktree-49';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(()=>evaluate(`!document.querySelector('.request-approval .primary-button').disabled`));
  assert.match(await evaluate(`document.querySelector('.request-approval').textContent`),/queue is paused/);
  await writeFile(path.join(output,'approval-desktop.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate(`window.failAction=true`); await click('.request-approval .primary-button');
  await until(()=>evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('Could not save')`));
  assert.equal(await evaluate(`document.querySelector('.request-approval select').value`),'worktree-49');
  assert.equal(await evaluate(`!!document.querySelector('.request-approval [role="alert"]')`),true);
  await until(()=>evaluate(`document.querySelector('.request-approval .primary-button').getBoundingClientRect().bottom < innerHeight`));
  const beforeRefresh=await evaluate('window.inboxReads');
  await evaluate('window.pollInbox()');
  await until(()=>evaluate(`window.inboxReads > ${beforeRefresh}`));
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.match(await evaluate(`document.querySelector('.request-approval [role="alert"]').textContent`),/Could not save/);
  await writeFile(path.join(output,'approval-error-desktop.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate(`window.failAction=false`); await click('.request-approval .primary-button');
  await until(()=>evaluate(`document.querySelector('.request-status')?.textContent === 'Waiting for computer'`));
  assert.equal(await evaluate(`window.sent.length`),1);
  assert.equal(await evaluate(`window.sent[0].input.target.workerId`),'019c3705-bee7-7d39-aed8-18bfd0344ae5');
  assert.equal(await evaluate(`window.sent[0].input.digest`),'a'.repeat(64));
  assert.equal(await evaluate(`document.querySelectorAll('[role="alert"]').length`),0);
  await click('.request-toolbar > button:last-child');
  await until(()=>evaluate(`!!document.querySelector('.request-compose')`));
  await evaluate(`(()=>{const s=document.querySelector('.request-compose select');s.value='destination';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const draft='  Please preserve my draft.\nAnd its whitespace.  ';
  await evaluate(`(()=>{const t=document.querySelector('.request-compose textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,${JSON.stringify(draft)});t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await until(()=>evaluate(`!document.querySelector('.request-compose .primary-button').disabled`));
  await evaluate('window.failAction=true'); await click('.request-compose .primary-button');
  await until(()=>evaluate(`document.querySelector('.request-compose [role="alert"]')?.textContent.includes('Could not send')`));
  await evaluate('window.pollInbox()');
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await evaluate(`document.querySelector('.request-compose textarea').value`),draft);
  assert.equal(await evaluate(`!!document.querySelector('.request-compose [role="alert"]')`),true);
  await evaluate('window.failAction=false'); await click('.request-compose .primary-button');
  await until(()=>evaluate(`!document.querySelector('.request-compose')`));
  const sends=await evaluate(`window.attempts.filter(input=>input.action==='send')`);
  assert.equal(sends.length,2); assert.deepEqual(sends[0],sends[1]); assert.equal(sends[1].input.prompt,draft);
  // A failed action belongs to its request, not the next folder the user opens.
  await click('.request-toolbar nav button:first-child'); await until(()=>evaluate(`!!document.querySelector('.request-row')`));
  await click('.request-row'); await evaluate('window.failAction=true');
  await click('.request-detail > button:last-child');
  await until(()=>evaluate(`!!document.querySelector('.request-detail [role="alert"]')`));
  await click('.request-back');
  assert.equal(await evaluate(`document.querySelectorAll('[role="alert"]').length`),0);
  await call('Emulation.setDeviceMetricsOverride',{width:760,height:780,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`),false);
  await writeFile(path.join(output,'requests-narrow.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate('window.showQueuedRequest()');
  await until(()=>evaluate(`!!document.querySelector('.queue-message-content')`));
  assert.match(await evaluate(`document.querySelector('.agent-handoff-label').textContent`),/Vikas Sharma.*Approved by Ankit/);
  assert.match(await evaluate(`document.querySelector('.queue-message-preview').textContent`),/Please review the sign-in flow/);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Edit queued message"]').disabled`),true);
  assert.equal(await evaluate(`document.querySelectorAll('.pasted-message').length`),0);
  const heights=await evaluate(`(()=>{const p=document.querySelector('.queue-message-preview'),l=document.querySelector('.agent-handoff-label');return {preview:p.getBoundingClientRect().height,label:l.getBoundingClientRect().bottom,top:p.getBoundingClientRect().top,line:parseFloat(getComputedStyle(p).lineHeight)}})()`);
  assert.ok(heights.top>=heights.label && heights.preview<=2*heights.line+1);
  await writeFile(path.join(output,'queued-request-desktop.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  console.log('Repository inbox, approval/send failures surviving polling, exact prompt retry, error reset on navigation, worktree selection, paused queue copy and narrow layout passed.');

} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
