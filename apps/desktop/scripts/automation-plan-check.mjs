/** The real Automations panel and review dialog with fixture answers. No computer or account. */
import { build } from 'esbuild';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const output = new URL('../../../.context/automation-plan-check/', import.meta.url);
await mkdir(output, { recursive: true });
await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';
import {AutomationsIndicator} from './renderer/AutomationsIndicator';import './renderer/styles.css';
createRoot(document.getElementById('root')).render(<header style={{display:'flex',justifyContent:'flex-end',padding:8}}><AutomationsIndicator/></header>);`,
    resolveDir: new URL('../', import.meta.url).pathname,
    loader: 'tsx',
  },
  bundle: true,
  jsx: 'automatic',
  format: 'esm',
  define: { 'import.meta.env': '{}' },
  outfile: new URL('fixture.js', output).pathname,
  loader: { '.woff2': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
  // Code blocks import Monaco's Vite worker entries; the fixture renders no editor, so stub them.
  plugins: [{ name: 'worker-stub', setup(b) {
    b.onResolve({ filter: /\?worker$/ }, (a) => ({ path: a.path, namespace: 'worker-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'worker-stub' }, () => ({ contents: 'export default class {}', loader: 'js' }));
  } }],
});

const bridge = `
const at='2026-12-26T16:30:00.000Z';
const script=['# Count slow DNS lookups','slow=0','for i in 1 2 3; do','  nslookup lucidity.build >/dev/null 2>&1 || slow=$((slow+1))','done','echo "{\\\\"failed_lookups\\\\": $slow}"'].join('\\n');
const job={id:'net',kind:'agent',name:'Internet for 3 days',enabled:false,catchUp:'once',nextRunAt:null,createdAt:at,updatedAt:at,
schedule:{frequency:'daily',time:'22:00',dayOfWeek:1,everyHours:4,timezone:'Asia/Kolkata'},
input:{workflow:'agent',name:'Internet for 3 days',brief:'Count the internet drops each day and tell me on the last day whether the connection is good enough for calls.',sources:[]},
plan:{data:['connection'],script:{runtime:'shell',source:script,timeoutSeconds:60},maxRuns:3},
planState:{hash:'a'.repeat(64),needsApproval:true},series:{since:at}};
const summary=['The connection dropped most on the first evening and was steady after that. It is good enough for calls, with one caveat about 3 minutes that could not be judged.','',
'Measured from 28 Dec 2026, 22:00 to 29 Dec 2026, 22:00 (Asia/Kolkata).','- Connection drops: 0, 0s down, longest 0s.','',
'| Run | Drops | Down | Longest | Unknown | failed_lookups |','| --- | --- | --- | --- | --- | --- |',
'| 27 Dec, 22:00 | 4 | 6m 10s | 3m 2s | 0s | 1 |','| 28 Dec, 22:00 | 1 | 40s | 40s | 3m 0s | 0 |','| 29 Dec, 22:00 | 0 | 0s | 0s | 0s | 0 |','',
'**Verdict over 3 runs**','- 5 connection drops, 6m 50s down in total.','- Worst: 27 Dec, 22:00 (4 drops). Best: 29 Dec, 22:00 (0 drops).','- 3m 0s could not be judged, so treat this as incomplete.'].join('\\n');
const run=(index,day,final)=>({id:'run'+index,jobId:'net',jobName:job.name,stage:'agent',trigger:'scheduled',status:'completed',startedAt:'2026-12-'+day+'T16:30:00.000Z',summary:final?summary:'A quiet day.',series:{since:at,index,final},directions:[],feedback:[]});
window.approvals=[];window.chosen=[];
const repo='/Users/me/Projects/lucidity';
const chats=[{repoId:repo,name:'lucidity: Main'},{repoId:repo,workerId:'01a2b23a-f62c-72b3-82d8-4dc00f6b3ae4',name:'lucidity: Watch the internet'}];
const watch={id:'disk',kind:'agent',name:'Low disk',enabled:false,catchUp:'skip',nextRunAt:null,createdAt:at,updatedAt:at,
schedule:{frequency:'manual',time:'09:00',dayOfWeek:1,everyHours:4,timezone:'Asia/Kolkata'},
input:{workflow:'agent',name:'Low disk',brief:'Tell me what is taking the space and make a task to clear it.',sources:[]},
plan:{data:['disk'],script:{runtime:'shell',source:script,timeoutSeconds:60},
triggers:[{kind:'disk-below',gigabytes:20,cooldownMinutes:360},{kind:'release',repository:'opencore-x/lucidity',cooldownMinutes:15},
{kind:'task-overdue',projectId:'019c3705-bee7-7d39-aed8-18bfd0344ae1',cooldownMinutes:60},{kind:'task-overdue',projectId:'019c3705-0000-7000-8000-000000000000',cooldownMinutes:60}],
actions:[{kind:'create-task',projectId:'019c3705-bee7-7d39-aed8-18bfd0344ae1',limit:1},{kind:'add-note',folder:'Reports/Disk',limit:1},{kind:'draft-email',folder:'Drafts',to:['team@example.com'],limit:1},{kind:'draft-pr',repoId:repo,folder:'docs/reports',limit:1}],chat:{repoId:repo}},
planState:{hash:'b'.repeat(64),needsApproval:true}};
const done={id:'disk1',jobId:'disk',jobName:watch.name,stage:'agent',trigger:'scheduled',status:'completed',startedAt:'2026-12-27T04:10:00.000Z',
summary:['Build caches are using most of the space.','','**Actions**','','- Created the task “Clear old build caches”.'].join('\\n'),
event:{kind:'disk-below',summary:'Free disk space fell to 18.2 GB, below 20 GB.',keys:['disk:1']},
actions:[{kind:'create-task',status:'done',title:'Clear old build caches'}],chatPost:{status:'posted'},directions:[],feedback:[]};
let plain={id:'brief',kind:'agent',name:'Morning notes',enabled:true,catchUp:'skip',nextRunAt:at,createdAt:at,updatedAt:at,
schedule:{frequency:'daily',time:'09:00',dayOfWeek:1,everyHours:4,timezone:'Asia/Kolkata'},
input:{workflow:'agent',name:'Morning notes',brief:'Summarise my notes.',sources:['notes']}};
let view={job,runs:[]};
const views={net:()=>view,disk:()=>({job:watch,runs:[done]}),brief:()=>({job:plain,runs:[]})};
const rows=()=>[{id:'net',name:view.job.name,status:view.job.planState.needsApproval?'Needs approval':'Finished',plan:true,custom:true},
{id:'disk',name:watch.name,status:'Needs approval',plan:true,custom:true},{id:'brief',name:plain.name,status:'Scheduled',custom:true,...(plain.plan?{plan:true}:{})}];
window.lucidityCode={platform:'darwin',subscribe:()=>()=>{},request:async(method,input)=>{
if(method==='connection')return {auth:'signed-in',account:{id:'fixture'},connected:true,presence:{daemonConnected:true,computer:{id:'mac',name:'Mac mini'},runtime:{protocol:1,features:['ask'],permissions:[],defaults:{chat:'claude',code:'claude'},providers:{claude:{auth:'authenticated'},codex:{auth:'authenticated'}}}}};
if(method==='automationJobs')return rows();
if(method==='automationChats')return chats;
if(method==='taskProjects')return [{id:'019c3705-bee7-7d39-aed8-18bfd0344ae1',name:'Lucidity'}];
if(method==='automationSetChat'){window.chosen.push(input);plain={...plain,plan:{data:[],chat:input.chat},planState:{hash:'c'.repeat(64),needsApproval:true}};return;}
if(method==='webhookAutomations')return [];
if(method==='automationPlan')return views[input.jobId]();
if(method==='automationApprove'){window.approvals.push(input);view={job:{...view.job,enabled:true,planState:{hash:'a'.repeat(64),needsApproval:false,approvedAt:at}},runs:[]};return;}
throw Error('Unexpected request '+method);}};
window.finish=()=>{view={job:{...view.job,enabled:false,series:{since:at,endedAt:'2026-12-29T16:31:00.000Z'}},runs:[run(3,29,true),run(2,28,false),run(1,27,false)]};};`;

const server = createServer(async (req, res) => {
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  try {
    const data = name === 'index.html'
      ? '<meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><style>html{background:#151515}</style><div id="root"></div><script src="/bridge.js"></script><script type="module" src="/fixture.js"></script>'
      : name === 'bridge.js' ? bridge : await readFile(new URL(name, output));
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const profile = await mkdtemp(new URL('browser-', output).pathname);
const child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' });
const until = async (fn) => {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error('Fixture timed out');
};
let socket;
try {
  let port;
  await until(async () => {
    try {
      port = (await readFile(profile + '/DevToolsActivePort', 'utf8')).split('\n')[0];
      return port;
    } catch {
      return false;
    }
  });
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') {
      const { exception, text } = message.params.exceptionDetails;
      errors.push(exception?.description ?? text);
    }
    if (pending.has(message.id)) {
      pending.get(message.id)(message.result);
      pending.delete(message.id);
    }
  };
  const call = (method, params = {}) => new Promise((resolve) => {
    const next = ++id;
    pending.set(next, resolve);
    socket.send(JSON.stringify({ id: next, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const capture = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 350));
    const shot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(new URL(name, output), Buffer.from(shot.data, 'base64'));
  };
  const click = async (selector) => {
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)).catch(() => {
      throw Error(`Nothing to click at ${selector}. ${errors.join('\n')}`);
    });
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const dialogText = () => evaluate(`document.querySelector('dialog')?.textContent ?? ''`);
  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 900, height: 820, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(() => evaluate(`!!document.querySelector('.automations-indicator .popover-trigger')`));
  await click('.automations-indicator .popover-trigger');
  await until(() => evaluate(`document.querySelector('.automation-overlay-row')?.textContent.includes('Needs approval') ?? false`));
  await capture('row.png');
  await click('.automation-overlay-row');
  await until(async () => (await dialogText()).includes('What it may do'));
  const review = await dialogText();
  for (const text of ['Internet connection history', 'This is not a sandbox', 'nslookup lucidity.build', 'good enough for calls', 'Daily at 22:00', 'after 3 scheduled runs'])
    assert.ok(review.includes(text), `the review shows ${text}`);
  await capture('approve.png');
  await click('dialog footer button');
  await until(async () => (await dialogText()).includes('Approved '));
  const [sent] = await evaluate('window.approvals');
  assert.equal(sent.enable, true);
  assert.deepEqual(sent.plan.data, ['connection']);
  assert.match(sent.plan.script.source, /nslookup/);
  assert.equal(await evaluate(`!!document.querySelector('dialog footer')`), false);

  await evaluate('window.finish()');
  await click('dialog header button');
  await until(() => evaluate(`!document.querySelector('dialog')`));
  await click('.automation-overlay-row');
  await until(async () => (await dialogText()).includes('Verdict over 3 runs'));
  assert.equal(await evaluate(`document.querySelectorAll('dialog details').length`), 3);
  assert.equal(await evaluate(`(()=>{const table=document.querySelector('dialog .markdown-table');return table.scrollWidth>table.clientWidth})()`), false, 'every compared column is visible');
  for (const width of [900, 420]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(()=>{const body=document.querySelector('dialog .modal-body');return body.scrollWidth>body.clientWidth})()`), false, `no sideways scroll at ${width}px`);
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 900, height: 820, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('dialog details table').scrollIntoView({block:'center'})`);
  await capture('results.png');
  await click('dialog header button');
  await until(() => evaluate(`!document.querySelector('dialog')`));
  await evaluate(`document.querySelectorAll('.automation-overlay-row')[1].click()`);
  await until(async () => (await dialogText()).includes('A task in the project “Lucidity”'));
  const watching = await dialogText();
  for (const text of ['No set time', 'below 20 GB', 'opencore-x/lucidity', 'Create one task a run in the project “Lucidity”', 'A task in the project “Lucidity” is overdue', 'A task in project 019c3705-0000-7000-8000-000000000000 is overdue', 'Reports/Disk', 'Nothing is sent',
    'Nothing is merged', 'Post each result in lucidity: Main', 'Running it yourself performs these too', 'Started because', 'Posted in the chat'])
    assert.ok(watching.includes(text), `the review shows ${text}`);
  const footer = () => evaluate(`(()=>{const body=document.querySelector('dialog .modal-body'),button=document.querySelector('dialog footer button'),
    box=button.getBoundingClientRect(),dialog=document.querySelector('dialog').getBoundingClientRect();
    return {scrolls:body.scrollHeight>body.clientHeight,top:box.top,shown:box.bottom<=Math.min(dialog.bottom,innerHeight)&&
    document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===button}})()`);
  const first = await footer();
  assert.deepEqual([first.scrolls, first.shown], [true, true], 'Approve is in view while the plan needs scrolling');
  await capture('triggers-actions.png');
  await evaluate(`document.querySelector('dialog .modal-body').scrollTop=1e6`);
  assert.equal((await footer()).top, first.top, 'the footer does not scroll with the body');
  await evaluate(`document.querySelector('dialog .modal-body').scrollTop=0`);
  await evaluate(`document.querySelector('dialog details').scrollIntoView({block:'end'})`);
  await capture('triggers-results.png');
  await click('dialog header button');
  await until(() => evaluate(`!document.querySelector('dialog')`));
  await capture('rows.png');
  await click('[aria-label="Choose where Morning notes posts results"]');
  await until(async () => (await dialogText()).includes('Post results in'));
  await until(() => evaluate(`document.querySelectorAll('dialog select option').length === 3`));
  await evaluate(`(()=>{const select=document.querySelector('dialog select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,select.options[2].value);
    select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(async () => (await dialogText()).includes('Post each result in'));
  const [chosen] = await evaluate('window.chosen');
  assert.deepEqual(chosen, { jobId: 'brief', chat: { repoId: '/Users/me/Projects/lucidity', workerId: '01a2b23a-f62c-72b3-82d8-4dc00f6b3ae4' } });
  await capture('chat.png');
  assert.deepEqual(errors, []);
  console.log(`Automation review checks passed. Screenshots in ${output.pathname}`);
} finally {
  socket?.close();
  child.kill();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profile, { recursive: true, force: true });
}
