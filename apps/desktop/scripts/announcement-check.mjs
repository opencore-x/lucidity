/** Real announcement components, isolated recipients and delivery responses. Never contacts agents. */
import { build } from 'esbuild';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const output = new URL('../../../.context/announcement-check/', import.meta.url);
await mkdir(output, { recursive: true });
await build({ stdin: { contents: `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {AnnouncementDialog} from './renderer/AnnouncementDialog';import {RepositorySidebar} from './renderer/RepositorySidebar';import './renderer/styles.css';
const base={path:'/fixture',repoPath:'/fixture',repoId:'fixture/lucidity',opened:true,isolated:true,provider:'codex',messages:[{id:'old:user',role:'user',text:'Earlier task'}],queue:[],canSend:true,sessions:{},status:'idle'};
const initial=[{...base,id:'interrupted',name:'Worktree 11',reviewRequestId:'old',status:'interrupted'},
{...base,id:'active',name:'Worktree 12',hasActiveTurn:true,status:'running',provider:'claude'},
{...base,id:'idle',name:'Worktree 13'}, {...base,id:'unavailable',name:'Worktree 14',canSend:false}];
function Fixture(){const[open,setOpen]=useState(false);const[workspaces,setWorkspaces]=useState(initial);
window.fixtureTargets=()=>workspaces;window.fixtureOpen=()=>setOpen(true);
window.fixtureDelivered=(id,requestId)=>setWorkspaces(current=>current.map(w=>w.id===id?{...w,messages:[...w.messages,{id:requestId+':user',role:'user',text:'Announcement'}]}:w));
return <><aside style={{width:280}}><RepositorySidebar workspaces={workspaces} selected="interrupted" collapsed={{}} repositoryOrder={[]} worktreeOrder={{}} archiving={new Set()} onReorder={()=>{}} onToggle={()=>{}} onSelect={()=>{}} onNew={()=>{}} onBrowse={()=>{}} onClose={()=>{}} onArchive={()=>{}} onSettings={()=>{}} onAnnounce={()=>setOpen(true)}/></aside><AnnouncementDialog open={open} workspaces={workspaces} onClose={()=>setOpen(false)}/></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: new URL('../', import.meta.url).pathname, loader: 'tsx' }, bundle: true, jsx: 'automatic', outfile: new URL('fixture.js', output).pathname, loader: { '.woff2': 'dataurl', '.ttf': 'dataurl' } });
const bridge = `window.sent=[];window.pending=[];window.lucidityCode={request:async(method,input)=>{
if(method==='announcementTargets'){if(!window.targetsReady)await new Promise(resolve=>window.finishTargets=()=>{window.targetsReady=true;resolve()});return {workspaces:window.fixtureTargets(),errors:{unavailable:'Computer could not read this conversation'}};}
if(method==='sendAnnouncement'){window.sent.push(input);return new Promise((resolve,reject)=>window.pending.push({resolve,reject,input}));}
throw Error('Unexpected request '+method);}};`;
const server = createServer(async (req,res) => {
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  try { const data = name === 'index.html' ? '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script>'+bridge+'</script><script src="/fixture.js"></script>' : await readFile(new URL(name,output));
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html'); res.end(data);
  } catch { res.statusCode=404;res.end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile = await mkdtemp(new URL('browser-',output).pathname);
const child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
const until = async fn => { for(let i=0;i<200;i++){ if(await fn()) return; await new Promise(r=>setTimeout(r,50)); } throw Error('Fixture timed out'); };
let socket;
try {
  let port;await until(async()=>{try{port=(await readFile(profile+'/DevToolsActivePort','utf8')).split('\n')[0];return port;}catch{}});
  const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise(r=>socket.onopen=r);
  let id=0;const pending=new Map();socket.onmessage=({data})=>{const m=JSON.parse(data);if(pending.has(m.id)){pending.get(m.id)(m.result);pending.delete(m.id);}};
  const call=(method,params={})=>new Promise(r=>{const n=++id;pending.set(n,r);socket.send(JSON.stringify({id:n,method,params}));});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const click=label=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='${label}');if(!b||b.disabled)throw Error('Unavailable button: ${label}');b.click();})()`);
  const checked=()=>evaluate(`[...document.querySelectorAll('.announcement-recipient')].filter(l=>l.querySelector('input').checked).map(l=>l.querySelector('strong').textContent)`);
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  await until(()=>evaluate(`!!document.querySelector('[aria-label="Announce to agents"]')`));
  await evaluate(`document.querySelector('[aria-label="Announce to agents"]').focus();document.activeElement.click()`);
  await until(()=>evaluate(`!!window.finishTargets`));
  assert.equal(await evaluate(`document.activeElement.tagName`),'TEXTAREA');
  assert.equal(await evaluate(`document.querySelector('.announcement-status').textContent`),'Loading agents…');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.announcement-status')).fontSize`),'12px');
  assert.equal(await evaluate(`document.querySelector('button[type="submit"]').disabled`),true);
  await evaluate('window.finishTargets()');
  await until(()=>evaluate(`document.querySelector('.announcement-status').textContent.includes('All 3 agents')`));
  assert.equal(await evaluate(`!!document.querySelector('.announcement-recipients')`),false);
  assert.equal(await evaluate(`!!document.querySelector('.announcement-tools')`),false);
  assert.match(await evaluate(`document.querySelector('textarea').placeholder`),/outage.*interrupted/);
  assert.equal(await evaluate(`document.querySelector('textarea').value`),'','placeholder never sends itself');
  assert.equal(await evaluate(`document.querySelector('button[type="submit"]').disabled`),true);
  await call('Emulation.setDeviceMetricsOverride',{width:900,height:820,deviceScaleFactor:1,mobile:false});
  const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(new URL('announcements.png',output),Buffer.from(shot.data,'base64'));
  await click('Choose agents');
  assert.equal((await checked()).length,3);
  await click('Resume interrupted work');
  assert.deepEqual(await checked(),['lucidity / Worktree 11']);
  assert.match(await evaluate(`document.querySelector('textarea').value`),/no new permissions/);
  for(const width of [900,360]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:820,deviceScaleFactor:1,mobile:false});
    const layout=await evaluate(`(()=>{const d=document.querySelector('dialog');return {overflow:d.scrollWidth>d.clientWidth,row:getComputedStyle(document.querySelector('.announcement-recipient')).flexDirection}})()`);
    assert.equal(layout.overflow,false);assert.equal(layout.row,'row');
  }
  await call('Emulation.setDeviceMetricsOverride',{width:900,height:820,deviceScaleFactor:1,mobile:false});
  await click('Active');assert.deepEqual(await checked(),['lucidity / Worktree 12']);
  await click('All');assert.equal(await evaluate(`!!document.querySelector('.announcement-recipients')`),false);
  await click('Choose agents');assert.equal((await checked()).length,3);
  await click('None');assert.equal((await checked()).length,0);
  await click('All');await click('Choose agents');
  await evaluate(`document.querySelector('.announcement-recipient:nth-child(3) input').click()`);
  await evaluate(`const f=document.querySelector('form');f.requestSubmit();f.requestSubmit();`);
  await until(()=>evaluate('window.sent.length===2'));
  assert.deepEqual(await evaluate('window.sent.map(s=>s.workspaceId)'),['interrupted','active']);
  await evaluate(`window.pending[0].resolve({requestId:'receipt-one'});window.pending[1].reject(Error('Connection interrupted'))`);
  await until(()=>evaluate(`document.querySelector('.announcement-recipients').textContent.includes('Check this conversation')`));
  assert.match(await evaluate(`document.querySelector('.announcement-recipients').textContent`),/Saved for delivery/);
  await evaluate(`window.fixtureDelivered('interrupted','receipt-one')`);
  await until(()=>evaluate(`document.querySelector('.announcement-recipients').textContent.includes('Received by computer')`));
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate(`!document.querySelector('dialog')`));
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`),'Announce to agents');
  await evaluate(`document.activeElement.click()`);
  await until(()=>evaluate(`document.querySelector('.announcement-recipients')?.textContent.includes('Check this conversation')`));
  assert.equal(await evaluate('window.sent.length'),2,'reopening does not resend');
  await click('New announcement');
  assert.equal(await evaluate(`!!document.querySelector('.announcement-recipients')`),false);
  assert.match(await evaluate(`document.querySelector('.announcement-status').textContent`),/All 3 agents/);
  await click('Choose agents');assert.equal((await checked()).length,3);
  assert.equal(await evaluate(`document.querySelector('textarea').value`),'');
  console.log('Announcement default-all, collapsed recipients, loading, placeholder, selection, preset, partial failure, receipt display, duplicate prevention, keyboard and narrow layout passed');
} finally {
  socket?.close();child.kill();server.close();await new Promise(r=>child.once('exit',r));await rm(profile,{recursive:true,force:true});
}
