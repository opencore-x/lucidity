/** Layout preview of the production React Native screen. Native controls are stand-ins; this is not native acceptance. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm, copyFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const desktop = fileURLToPath(new URL('..', import.meta.url));
const root = path.resolve(desktop, '../mobile');
const output = path.resolve(root, '../../.context/agent-requests/mobile-layout');
await mkdir(output, { recursive: true });
for (const weight of ['400Regular','600SemiBold']) await copyFile(path.join(root, 'node_modules/@expo-google-fonts/dm-sans', weight, `DMSans_${weight}.ttf`), path.join(output, `DMSans_${weight}.ttf`));
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixtures = {
  'expo-router': `export const Stack={Screen:()=>null};export const useRouter=()=>({push:()=>{}});export const useLocalSearchParams=()=>({});`,
  'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({top:0,bottom:24,left:0,right:0});`,
  '@/hooks/useColorScheme': `export const useColorScheme=()=>({colorScheme:location.search.includes('dark')?'dark':'light'});`,
  '@expo/ui': `import React,{useState} from 'react';export function Host({children}){return <div style={{width:'100%'}}>{children}</div>};export function Button({label,children,onPress,disabled,variant}){return <button disabled={disabled} onClick={onPress} style={{width:'100%',minHeight:44,border:variant==='outlined'?'1px solid #8886':'0',borderRadius:10,padding:10,background:variant==='filled'?'#7959d9':'transparent',color:variant==='filled'?'white':'inherit',opacity:disabled?.4:1,font:'inherit'}}>{children??label}</button>};export function Text({children}){return <span>{children}</span>};export function TextInput({value,placeholder}){return <textarea placeholder={placeholder} value={value.value} onChange={e=>value.set(e.target.value)} style={{width:'100%',minHeight:180}}/>};export function useNativeState(initial){const [value,set]=useState(initial);return {value,set};}`,
  '@/hooks/useRepositoryRequests': `import {useState} from 'react';
const sender={id:'019c3705-bee7-7d39-aed8-18bfd0344ae2',name:'Vikas Sharma',handle:'vikas',avatarUrl:null};
const recipient={...sender,id:'019c3705-bee7-7d39-aed8-18bfd0344ae1',name:'Ankit'};
export function useRepositoryRequests(){const [status,setStatus]=useState('pending');const [mutationError,setError]=useState('');const [refresh,setRefresh]=useState(0);window.refreshInbox=()=>setRefresh(refresh+1);const row={id:'request',sender,recipient,prompt:'Please review the sign-in flow and improve the empty states. Keep the current layout and preserve saved drafts.\\n'+Array.from({length:15},(_,i)=>'Check '+(i+1)+': retain the existing keyboard behavior.').join('\\n'),status,repoId:'opencore/lucidity',projectName:'Lucidity',computerId:'mac',digest:'a'.repeat(64)};
return {accountId:recipient.id,computerId:'mac',repos:[],data:{requests:[row],destinations:[],projects:[]},busy:false,isPending:false,isRefetching:false,deliveryReady:true,mutationError,clearMutationError:()=>setError(''),refetch:window.refreshInbox,loadTargets:async()=>{},targets:[{id:'worktree-49',title:'Worktree 49 · Sign-in refinements',branch:'feature/sign-in',target:{workerId:'worktree-49',mode:'worktree',conversationRevision:'0',expectedBranch:'feature/sign-in'}}],act:async input=>{setError('');if(window.failAction){setError('Could not save approval. Try again.');throw Error('Could not save approval. Try again.');}window.approved=input;setStatus('approved');}};}`,
};
const fixture = `import React from 'react';import {createRoot} from 'react-dom/client';import Screen from './components/native/RepositoryRequestsScreen';createRoot(document.getElementById('root')).render(<Screen/>);`;
await build({stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',outfile:path.join(output,'fixture.js'),platform:'browser',format:'esm',tsconfig:path.join(root,'tsconfig.json'),define:{__DEV__:'true','process.env.NODE_ENV':'"development"'},loader:{'.js':'jsx','.woff2':'file','.ttf':'file','.png':'file'},
plugins:[{name:'native-layout-fixture',setup(b){b.onResolve({filter:/.*/},args=>{
if(args.path==='react-native')return {path:path.resolve(root,'node_modules/react-native-web/dist/index.js')};
if(fixtures[args.path])return {path:args.path,namespace:'fixture'};
});b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path],loader:'tsx',resolveDir:root}));}}]});
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/' || req.url === '/?dark') { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:100%;margin:0}#root{display:flex;flex-direction:column}@font-face{font-family:DMSans_400Regular;src:url(/DMSans_400Regular.ttf)}@font-face{font-family:DMSans_600SemiBold;src:url(/DMSans_600SemiBold.ttf)}body{font-family:DMSans_400Regular,Arial}button{cursor:pointer}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'); return; }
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
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  await until(()=>evaluate(`document.body.textContent.includes('Vikas Sharma')`));
  await evaluate('document.fonts.ready');
  await writeFile(path.join(output,'mobile-inbox-light.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate(`Array.from(document.querySelectorAll('[role="button"]')).find(e=>e.textContent.includes('Vikas Sharma')).click()`);
  await until(()=>evaluate(`document.body.textContent.includes('Choose a worktree')`));
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue').disabled`),true);
  await evaluate(`document.querySelector('[role="radio"]').click()`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth>innerWidth`),false);
  await writeFile(path.join(output,'mobile-approval-light.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue').disabled`),false);
  await evaluate(`window.failAction=true;Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue').click()`);
  await until(()=>evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('Could not save')`));
  await evaluate('window.refreshInbox()');
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.match(await evaluate(`document.querySelector('[role="radio"]').textContent`),/^✓/);
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue').disabled`),false);
  assert.equal(await evaluate(`(()=>{const a=document.querySelector('[role="alert"]');const button=Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue');return a.getBoundingClientRect().bottom<=button.getBoundingClientRect().top;})()`),true);
  await evaluate(`document.querySelector('[role="alert"]').scrollIntoView({block:'center'})`);
  await writeFile(path.join(output,'mobile-approval-error-light.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate('window.failAction=false');
  await evaluate(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Approve & queue').click()`);
  await until(()=>evaluate(`document.body.textContent.includes('Waiting for computer')`));
  assert.equal(await evaluate('window.approved.body.digest'),'a'.repeat(64));
  assert.equal(await evaluate('window.approved.body.target.workerId'),'worktree-49');
  assert.equal(await evaluate(`document.querySelectorAll('[role="alert"]').length`),0);
  await evaluate(`window.failAction=true;Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='Withdraw approval').click()`);
  await until(()=>evaluate(`!!document.querySelector('[role="alert"]')`));
  await evaluate(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='All requests').click()`);
  await until(()=>evaluate(`document.body.textContent.includes('New request')`));
  assert.equal(await evaluate(`document.querySelectorAll('[role="alert"]').length`),0);
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?dark`});
  await until(()=>evaluate(`document.body.textContent.includes('Vikas Sharma')`));
  await evaluate(`document.body.style.color='#eee'`);
  await writeFile(path.join(output,'mobile-inbox-dark.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await call('Emulation.setDeviceMetricsOverride',{width:820,height:1180,deviceScaleFactor:1,mobile:true});
  await evaluate(`Array.from(document.querySelectorAll('[role="button"]')).find(e=>e.textContent.includes('Vikas Sharma')).click()`);
  await until(()=>evaluate(`document.body.textContent.includes('Choose a worktree')`));
  await writeFile(path.join(output,'tablet-approval-dark.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  console.log('Production React Native layout preview passed at phone and tablet widths, light/dark. Native controls require on-device acceptance.');

} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
