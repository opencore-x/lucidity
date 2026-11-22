/** Exercise the production Activity Plan with isolated conversation fixtures. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/worktree-plan/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';

import './renderer/styles.css';
const plan = {revision:1, title:'Release checks', retired:false, updatedAt:new Date().toISOString(), updatedBy:'agent', items:[
 {id:'prepare',text:'Prepare the update',status:'complete',evidence:'Synthetic fixture: package checks passed.'},
 {id:'pair',text:'Verify pairing',status:'complete',evidence:'Synthetic fixture: reconnect test passed.'},
 {id:'test',text:'Test automatic update',status:'working'},
 {id:'recover',text:'Verify recovery after interruption',status:'planned'},
 {id:'release',text:'Publish the approved release',status:'planned'}]};
let state = {status:'ready',plan:null,overview:{title:'Desktop update rollout',summary:'Keep the update reliable across computers. Check installation, pairing and recovery before publishing.',topics:[{id:'one',title:'Update checks',summary:'The current implementation is ready for isolated recovery checks.',decisions:[]},{id:'two',title:'Installation and pairing',summary:'Installation and reconnect checks completed in the fixture.',decisions:[]}]}};
const root = createRoot(document.getElementById('root'));
let workspace = {id:'fixture',name:'Desktop update rollout',messages:[],writable:true,planRevision:0,conversationRevision:'0'};
window.reads=0;window.writes=[];window.failSave=false;window.uncertain=false;
const receipts = new Map();
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method,input){
 if(method==='conversationOverview'){window.reads++;return structuredClone(state)}
 if(method==='updateWorktreePlan'){
  const u=input.update;window.writes.push(structuredClone(u));if(window.failSave)throw Error('Offline');
  if(receipts.has(u.mutationId))return receipts.get(u.mutationId);
  if(u.revision!==state.plan.revision)throw Error('Plan changed. Review latest.');
  const items=new Map(state.plan.items.map(i=>[i.id,i]));for(const id of u.remove??[])items.delete(id);for(const i of u.upsert??[])items.set(i.id,{...items.get(i.id),...i});
  state.plan={...state.plan,title:u.title??state.plan.title,retired:u.retired??state.plan.retired,revision:u.revision+1,items:(u.order??[...items.keys()]).map(id=>items.get(id))};
  receipts.set(u.mutationId,structuredClone(state.plan));
  if(window.uncertain){window.uncertain=false;throw Error('Acknowledgement lost')}
  return structuredClone(state.plan);
 }
}};
const { ActivityPanel } = await import('./renderer/ActivityPanel'); const { WorkbenchNotices } = await import('./src/workbenchNotices'); const notices = new WorkbenchNotices();
const render=()=>root.render(<main style={{height:'100vh',maxWidth:380,margin:'0 auto',borderLeft:'1px solid #303030',borderRight:'1px solid #303030'}}><ActivityPanel workspace={workspace} notices={notices}/></main>);
window.showPlan=()=>{state.plan=structuredClone(plan);workspace={...workspace,planRevision:1};render()};
window.remoteEdit=()=>{state.plan={...state.plan,revision:state.plan.revision+1,items:[...state.plan.items,{id:'remote',text:'Keep the newer agent step',status:'planned'}]};workspace={...workspace,planRevision:state.plan.revision};render()};
window.setWritable=value=>{workspace={...workspace,writable:value};render()};
render();
`;
await build({ stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',outfile:path.join(output,'fixture.js'),platform:'browser',format:'esm',loader:{'.woff2':'file','.woff':'file','.ttf':'file','.svg':'file'} });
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
    const {x, y} = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)}); element.scrollIntoView({block:'nearest'});
      const bounds = element.getBoundingClientRect(); return {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
    })()`);
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', x, y});
    await call('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, x, y});
    await call('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, x, y});
  };

  await call('Emulation.setDeviceMetricsOverride', {width: 620, height: 860, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`!!document.querySelector('.activity-topics')`));
  assert.equal(await evaluate(`!!document.querySelector('.worktree-plan')`), false, 'no opt-in means no plan UI');
  await evaluate('window.showPlan()');
  await until(() => evaluate(`!!document.querySelector('.worktree-plan')`));
  assert.equal(await evaluate(`document.querySelector('.activity-summary').nextElementSibling.matches('.worktree-plan') && document.querySelector('.worktree-plan').nextElementSibling.matches('.activity-topics')`), true);
  assert.equal(await evaluate(`document.querySelector('.plan-count').textContent`), '2 of 5');
  assert.equal(await evaluate(`document.querySelectorAll('.plan-item').length`), 3);
  assert.equal(await evaluate(`document.querySelector('[aria-current="step"]').textContent.includes('Working')`), true);
  await evaluate('document.fonts.ready');
  await writeFile(path.join(output,'plan-activity.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.worktree-plan > .activity-read-more');
  assert.equal(await evaluate(`document.querySelectorAll('.plan-item').length`),5);
  await writeFile(path.join(output,'plan-statuses.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.plan-item details summary');
  assert.match(await evaluate(`document.querySelector('.plan-item details[open]').textContent`), /Synthetic fixture/);
  await click('[aria-label="Edit plan"]');
  const setInput=async(selector,value)=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await setInput('.plan-editor form > label input','My reviewed rollout');
  await evaluate('window.failSave=true');
  await click('.plan-editor button[type=submit]');
  await until(()=>evaluate(`document.querySelector('.plan-editor [role=alert]')?.textContent.includes('Offline')`));
  assert.equal(await evaluate(`document.querySelector('.plan-editor form > label input').value`),'My reviewed rollout');
  await click('[aria-label="Close dialog"]');
  await click('[aria-label="Edit plan"]');
  assert.equal(await evaluate(`document.querySelector('.plan-editor form > label input').value`),'My reviewed rollout','failed draft survives reopening');
  await evaluate('window.failSave=false;window.uncertain=true');
  await click('.plan-editor button[type=submit]');
  await until(()=>evaluate(`document.querySelector('.plan-editor [role=alert]')?.textContent.includes('Acknowledgement lost')`));
  await click('.plan-editor button[type=submit]');
  await until(()=>evaluate(`!document.querySelector('.plan-editor')`));
  assert.equal(await evaluate(`new Set(window.writes.map(w=>w.mutationId)).size`),1,'failed/uncertain retries reuse the same mutation ID');
  assert.equal(await evaluate(`document.querySelector('.worktree-plan h3').textContent`),'My reviewed rollout');
  await click('[aria-label="Edit plan"]');
  await setInput('.plan-editor fieldset input','My edited step');
  await evaluate('window.remoteEdit()');
  await until(()=>evaluate(`!!document.querySelector('.plan-conflict')`));
  assert.equal(await evaluate(`document.querySelector('.plan-editor button[type=submit]').disabled`),true);
  await click('.plan-conflict summary');
  await click('.plan-conflict button');
  assert.equal(await evaluate(`document.querySelectorAll('.plan-editor fieldset').length`),6,'reconciliation retains newly added agent items');
  await click('[aria-label="Move step 1 down"]');
  assert.equal(await evaluate(`!!document.querySelector('.plan-editor')`),true,'reorder must not submit form');
  await evaluate('window.setWritable(false)');
  await until(()=>evaluate(`document.querySelector('.plan-editor button[type=submit]').disabled`));
  await evaluate('window.setWritable(true)');
  await until(()=>evaluate(`!document.querySelector('.plan-editor button[type=submit]').disabled`));
  await click('.plan-editor button[type=submit]');
  await until(()=>evaluate(`!document.querySelector('.plan-editor')`));
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:580,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate(`document.documentElement.scrollWidth>innerWidth`),false);
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await click('[aria-label="Edit plan"]');
  await until(()=>evaluate(`!!document.querySelector('.plan-editor form > label input')`));
  await evaluate(`document.querySelector('.plan-editor form > label input').focus()`);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.equal(await evaluate(`document.activeElement.matches(':focus-visible')`),true);
  await writeFile(path.join(output,'plan-editor-narrow.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.plan-retire input');
  await click('.plan-editor button[type=submit]');
  await until(()=>evaluate(`document.querySelector('.worktree-plan').classList.contains('is-retired')`));
  assert.equal(await evaluate(`document.querySelector('.plan-count').textContent`),'Retired');
  console.log('PASS: optional Plan placement, status/evidence, long list, keyboard/narrow UI, durable failed drafts, idempotent retry, conflict reconciliation, observer guard and retirement.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
