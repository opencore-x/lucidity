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
 {id:'prepare',text:'Prepare the update',status:'complete',evidence:'Synthetic fixture: package checks passed for candidate abcdef0123456789abcdef0123456789abcdef0123. The integrated candidate passed focused tests, build and browser checks. Local checkout is up to date.'},
 {id:'pair',text:'Verify pairing',status:'complete',evidence:'Synthetic fixture: reconnect test passed.'},
 {id:'test',text:'Test automatic update',status:'working'},
 {id:'recover',text:'Verify recovery after interruption',status:'planned'},
 {id:'release',text:'Publish the approved release',status:'planned'}]};
let state = {status:'ready',plan:null,overview:{title:'Desktop update rollout',summary:'Keep the update reliable across computers. Check installation, pairing and recovery before publishing. Keep the remaining release checks visible alongside conversation activity.',topics:[{id:'one',title:'Update checks',summary:'The current implementation is ready for isolated recovery checks.',decisions:[]},{id:'two',title:'Installation and pairing',summary:'Installation and reconnect checks completed in the fixture.',decisions:[]}]}};
const root = createRoot(document.getElementById('root'));
let workspace = {id:'fixture',name:'Desktop update rollout',messages:[],writable:true,planRevision:0,conversationRevision:'0'};
window.reads=0;window.writes=[];
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method,input){
 if(method==='conversationOverview'){window.reads++;return structuredClone(state)}
 window.writes.push(method);throw Error('Unexpected mutation: '+method);
}};
const { ActivityPanel } = await import('./renderer/ActivityPanel'); const { WorkbenchNotices } = await import('./src/workbenchNotices'); const notices = new WorkbenchNotices();
const render=()=>root.render(<main style={{height:'100vh',maxWidth:380,margin:'0 auto',borderLeft:'1px solid #303030',borderRight:'1px solid #303030'}}><ActivityPanel workspace={workspace} notices={notices}/></main>);
window.showPlan=()=>{state.plan=structuredClone(plan);workspace={...workspace,planRevision:1};render()};
window.remoteEdit=()=>{state.plan={...state.plan,revision:state.plan.revision+1,items:[...state.plan.items,{id:'remote',text:'Keep the newer agent step',status:'planned'}]};workspace={...workspace,planRevision:state.plan.revision};render()};
window.retirePlan=()=>{state.plan={...state.plan,revision:state.plan.revision+1,retired:true};workspace={...workspace,planRevision:state.plan.revision};render()};
window.waitingPlan=()=>{state.plan={...state.plan,revision:state.plan.revision+1,items:state.plan.items.map(i=>({...i,status:i.status==='working'?'waiting':i.status}))};workspace={...workspace,planRevision:state.plan.revision};render()};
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
  await until(()=>evaluate(`!!document.querySelector('.activity-summary > .activity-read-more')`));
  await writeFile(path.join(output,'plan-activity.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.worktree-plan > .activity-read-more');
  assert.equal(await evaluate(`document.querySelectorAll('.plan-item').length`),5);
  await writeFile(path.join(output,'plan-statuses.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.plan-item details summary');
  assert.match(await evaluate(`document.querySelector('.plan-item details[open]').textContent`), /Synthetic fixture/);
  const checkEvidence = async () => {
    const geometry = await evaluate(`(() => {
      const details=document.querySelector('.plan-item details[open]');
      const body=details.closest('.plan-item').querySelector(':scope > div').getBoundingClientRect();
      const evidence=details.querySelector('p').getBoundingClientRect();
      const summary=details.querySelector('summary').getBoundingClientRect();
      const status=details.querySelector('small').getBoundingClientRect();
      const label=details.querySelector('summary > span').getBoundingClientRect();
      return {aligned:Math.abs(evidence.left-body.left)<1, fullWidth:Math.abs(evidence.width-body.width)<1,
        below:evidence.top>=summary.bottom+6, sameRow:status.bottom>label.top && label.bottom>status.top,
        fits:document.documentElement.scrollWidth<=innerWidth};
    })()`);
    assert.deepEqual(geometry,{aligned:true,fullWidth:true,below:true,sameRow:true,fits:true},'expanded evidence uses the task width below its compact status row');
  };
  await checkEvidence();
  await writeFile(path.join(output,'plan-evidence.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await call('Page.bringToFront');
  await evaluate(`document.querySelector('.plan-item details summary').focus()`);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until(()=>evaluate(`!document.querySelector('.plan-item details').open`));
  await click('.plan-item details summary');
  await checkEvidence();
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Edit plan"], .plan-editor, [role="dialog"]')`),false,'plan changes are chat-driven');
  const gap=await evaluate(`document.querySelector('.worktree-plan').getBoundingClientRect().top-document.querySelector('.activity-summary').getBoundingClientRect().bottom`);
  assert.ok(gap >= 12 && gap <= 18, 'summary-to-plan gap stays compact');
  await evaluate('window.remoteEdit()');
  await until(()=>evaluate(`document.querySelector('.plan-count').textContent==='2 of 6'`));
  assert.match(await evaluate(`document.querySelector('.worktree-plan').textContent`), /Keep the newer agent step/,'agent revision pushes update the visible plan');
  await evaluate('window.waitingPlan()');
  await until(()=>evaluate(`!!document.querySelector('.plan-item.is-waiting')`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.plan-label')).color`),'rgb(217, 189, 114)','yellow hint remains with no working step');
  await click('.worktree-plan > .activity-read-more');
  await writeFile(path.join(output,'plan-chat-driven.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:580,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate(`document.documentElement.scrollWidth>innerWidth`),false);
  await call('Page.bringToFront');
  await evaluate(`document.querySelector('.worktree-plan > .activity-read-more').focus()`);
  assert.equal(await evaluate(`document.activeElement.matches('.worktree-plan > .activity-read-more')`),true);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until(()=>evaluate(`document.querySelector('.worktree-plan > .activity-read-more').getAttribute('aria-expanded')==='true'`));
  assert.equal(await evaluate(`document.querySelectorAll('.plan-item').length`),6);
  await click('.plan-item details summary');
  await checkEvidence();
  await writeFile(path.join(output,'plan-narrow.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate('window.retirePlan()');
  await until(()=>evaluate(`document.querySelector('.worktree-plan').classList.contains('is-retired')`));
  assert.equal(await evaluate(`document.querySelector('.plan-count').textContent`),'Retired');
  assert.deepEqual(await evaluate('window.writes'),[],'viewing a plan never sends manual mutations');
  console.log('PASS: optional Plan placement, status/evidence, full-width evidence reveal, keyboard accordion, compact gap, muted yellow hint, chat-driven updates, keyboard/narrow UI and retirement.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
