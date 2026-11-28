/** Exercise AI account settings with synthetic profiles, without native sign-in. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/provider-accounts/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css'; import './renderer/settings.css';
const connection = { auth: 'signed-in', account: { id: 'fixture-user' }, connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'fixture-computer', name: 'Test computer' } } };
const config = { chatProvider:'claude', codeProvider:'codex', briefingTime:'08:00', weeklyReview:true, weeklyReviewDay:0, weeklyReviewTime:'18:00', delivery:'stdout', machineName:'Test computer', timezone:null, capabilities:{tasks:false,memory:false,automations:false}, agentMode:'off', shellCwd:'/fixture', repos:[], hasOauthToken:false };
window.accountView = { revision: 0, accounts: ['claude','codex'].map(provider=>({provider,id:'current',label:'Current computer account',source:'current',status:'unknown'})), routing:{defaults:{claude:'current',codex:'current'},rules:[]},logins:[] };
window.writes=[]; window.failAccounts=false; window.claudeConnected=true;
window.configReads=0;
const connectionReady = new Promise(resolve => { window.releaseConnection = resolve; });
Object.defineProperty(navigator, 'clipboard', { value: { async writeText(value) { window.copiedCommand = value; } } });
window.lucidityCode = { platform:'darwin', subscribe(listener){ window.connectionEvent=listener; return ()=>{}; }, async request(method,input){
 if(method==='connection'){ await connectionReady; return connection; }
 if(method==='computerSettings'){ window.configReads++; return {computerId:'fixture-computer',config}; }
 if(method==='providerAccounts'){
  if(window.failAccounts)throw Error('Fixture computer unavailable');
  const c=input.command, v=window.accountView;
  if(c.action!=='list'){
    if(window.blockWrites)throw Error('This action is not supported by the connected relay.');
    window.writes.push(c);
  }
  if(c.inspectCurrent && !window.inspectionStarted){
    window.inspectionStarted=true;
    await new Promise(resolve => { window.releaseInspection = resolve; });
  }
  if(c.action==='list' && c.inspectCurrent)for(const current of v.accounts.filter(a=>a.id==='current')){
    if(current.provider==='codex' || window.claudeConnected)Object.assign(current,{status:'signed-in',identity:current.provider+'@example.test',plan:current.provider==='claude'?'Claude Max':undefined});
    else current.status='sign-in-needed';
  }
  if(c.action==='add')v.accounts.push({id:'11111111-1111-4111-8111-111111111111',provider:c.provider,label:c.label,source:c.directory?'existing':'managed',status:'unknown'});
  if(c.action==='rename')v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId).label=c.label;
  if(c.action==='check' && c.provider==='claude' && !window.claudeConnected)Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'sign-in-needed'});
  else if(c.action==='check')Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'signed-in',identity:'example@example.test'});
  if(c.action==='route'){v.routing=c.routing;v.revision++;}
  if(c.action==='login')v.logins=[{id:'22222222-2222-4222-8222-222222222222',provider:c.provider,accountId:c.accountId,state:'waiting',
    ...(c.provider==='claude' ? {message:'Finish Claude sign-in in the browser on your paired computer.'} :
      {message:'Open provider sign-in',code:'TEST-CODE',url:'https://auth.openai.com/codex/device'}),expiresAt:Date.now()+600000}];
  if(c.action==='cancel')v.logins=[];
  return structuredClone(v);
 }
}};
const { SettingsPage } = await import('./renderer/SettingsPage');
createRoot(document.getElementById('root')).render(<SettingsPage onClose={()=>{}} />);
`;
// The unrelated hidden Appearance pane loads Monaco workers through Vite.
// Keep this fixture on the production Settings shell and AI accounts pane.
const plugins = [{ name: 'omit-appearance-preview', setup(builder) {
  builder.onResolve({ filter: /^\.\/AppearanceSettings$/ }, () => ({ path: 'appearance', namespace: 'fixture' }));
  builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export function AppearanceSettings() { return null; }' }));
} }];
await build({ plugins, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, bundle: true, jsx: 'automatic', outfile: path.join(output, 'fixture.js'), platform: 'browser', format: 'esm', loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file' } });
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
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});

  await until(() => evaluate(`!!document.querySelector('.settings-sidebar nav')`));
  await evaluate(`[...document.querySelectorAll('.settings-sidebar nav button')].find(b=>b.textContent==='AI accounts').click()`);
  await until(() => evaluate(`document.querySelectorAll('.provider-account-options button:disabled').length === 2`));
  await evaluate('window.releaseConnection()');
  await until(() => evaluate(`document.querySelectorAll('.provider-account').length===1`));
  const visibleFields = () => evaluate(`[...document.querySelectorAll('.provider-account-settings input, .provider-account-settings select')].filter(field => field.checkVisibility()).length`);
  assert.match(await evaluate(`document.querySelector('.settings-intro').textContent`), /multiple Claude or Codex accounts/);
  assert.match(await evaluate(`document.querySelector('.provider-account-assignments > summary').textContent`), /Assign accounts to repositories.*personal account/s);
  assert.equal(await visibleFields(), 0, 'the first view introduces the actions before showing fields');
  assert.equal(await evaluate(`document.querySelector('.provider-account-assignments').open`),false);
  const button = async label => evaluate(`([...document.querySelectorAll('.provider-account-settings button')].find(b=>(b.getAttribute('aria-label') ?? b.textContent)===${JSON.stringify(label)})).click()`);
  const text = async (selector,value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const select = async (selector,value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(() => evaluate('!!window.releaseInspection'));
  assert.equal(await evaluate('window.configReads'), 0);
  await button('Codex');
  assert.match(await evaluate(`document.querySelector('.provider-account-option-primary').textContent`), /Sign in with ChatGPT/);
  await button('Claude Code');
  assert.equal(await evaluate(`document.querySelector('.provider-account-identity') === null`), true);
  await evaluate('window.releaseInspection()');
  await until(() => evaluate(`document.querySelector('.provider-account-details')?.textContent.includes('Claude Max')`));
  assert.equal(await evaluate(`!!document.querySelector('.settings-computer-status')`), false);
  const cardSizes = await evaluate(`[...document.querySelectorAll('.provider-account-options .option-card')].map(e => [e.offsetWidth, e.offsetHeight])`);
  assert.equal(cardSizes.length, 2);
  assert.ok(cardSizes.every(([width, height]) => Math.abs(width - height) <= 1), JSON.stringify(cardSizes));
  assert.equal(await evaluate(`document.querySelector('.provider-account-options').getBoundingClientRect().bottom < document.querySelector('.provider-account-group').getBoundingClientRect().top`), true);
  assert.match(await evaluate(`document.querySelector('.provider-account-copy').textContent`), /CLIDefaultc•••@example.test.*Claude Max/);
  assert.doesNotMatch(await evaluate(`document.querySelector('.provider-account-settings').innerHTML`), /claude@example.test/);
  assert.match(await evaluate(`document.querySelector('.provider-account-options').textContent`), /Sign in to a new account.*Add a second Claude account.*Link a CLI profile/);
  const identityPoint = await evaluate(`(()=>{const b=document.querySelector('.provider-account-identity').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);
  await call('Input.dispatchMouseEvent', {type:'mouseMoved', ...identityPoint});
  await until(() => evaluate(`document.querySelector('.provider-account-identity')?.textContent === 'claude@example.test'`));
  await call('Input.dispatchMouseEvent', {type:'mouseMoved', x:1, y:1});
  await until(() => evaluate(`document.querySelector('.provider-account-identity')?.textContent === 'c•••@example.test'`));
  await evaluate(`document.querySelector('[aria-label="Refresh accounts"]').focus()`);
  await call('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
  await call('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
  await until(() => evaluate(`document.activeElement?.textContent === 'claude@example.test'`));
  await evaluate('document.activeElement.blur()');
  assert.equal(await evaluate(`document.querySelector('.provider-account-identity')?.textContent`), 'c•••@example.test');
  assert.deepEqual(await evaluate('window.writes'), []);
  await evaluate(`window.claudeConnected=false; delete window.accountView.accounts[0].identity;`);
  await button('Refresh accounts');
  await until(() => evaluate(`document.querySelector('.provider-account-status')?.textContent === 'Signed out'`));
  await button('Copy command');
  assert.equal(await evaluate('window.copiedCommand'), 'claude auth login');
  await writeFile(path.join(output,'accounts-overview.png'), Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.provider-account-option-primary');
  await until(() => evaluate(`document.querySelector('.provider-account-login')?.textContent.includes('Finish Claude sign-in')`));
  assert.deepEqual(await evaluate('window.writes.at(-1)'), {action:'login', provider:'claude', accountId:'current'});
  await evaluate(`Object.assign(window.accountView.logins[0], {state:'expired',message:'Sign-in expired. Try again.'})`);
  await until(() => evaluate(`document.querySelector('.provider-account-login[data-state="expired"]')?.textContent.includes('Try sign-in again')`));
  await button('Try sign-in again');
  await until(() => evaluate(`!!document.querySelector('.provider-account-login[data-state="waiting"]')`));
  await evaluate(`window.claudeConnected=true; Object.assign(window.accountView.accounts[0],{status:'signed-in',identity:'example@example.test',plan:'Claude Max'}); window.accountView.logins[0].state='complete'`);
  await until(() => evaluate(`document.querySelector('.provider-account-identity')?.textContent==='e•••@example.test'`));
  assert.match(await evaluate(`document.querySelector('.provider-account-copy').textContent`), /Claude Max/);
  assert.equal(await evaluate(`document.querySelector('.provider-account-status').textContent`), 'Connected');
  await click('[aria-label="Rename Claude account CLI"]');
  await text('input[aria-label="Claude account name"]','Personal');
  await button('Save name');
  await until(() => evaluate(`document.querySelector('.provider-account-copy')?.textContent.includes('Personal')`));
  await evaluate(`window.claudeConnected=false`);
  await button('Refresh accounts');
  await until(() => evaluate(`document.querySelector('.provider-account-status')?.textContent==='Sign-in needed'`));
  assert.match(await evaluate(`document.querySelector('.provider-account-copy').textContent`), /e•••@example.test/);
  assert.equal(await evaluate(`document.querySelector('.provider-account-copy').textContent.includes('Claude Max')`), false);

  await button('Codex');
  assert.equal(await visibleFields(), 0, 'switching providers closes the previous profile controls');
  await until(() => evaluate(`document.querySelector('.provider-account-status')?.textContent==='Connected'`));
  assert.match(await evaluate(`document.querySelector('.provider-account-copy').textContent`), /c•••@example.test/);
  assert.match(await evaluate(`document.querySelector('.provider-account-options').textContent`), /Add a second Codex account/);
  await click('.provider-account-option-primary');
  await text('#provider-add-account input[placeholder="Work or Personal"]','Work');
  await evaluate(`document.querySelector('#provider-add-account').requestSubmit()`);
  await until(() => evaluate(`document.querySelector('.provider-account-settings').textContent.includes('TEST-CODE')`));
  assert.deepEqual(await evaluate('window.writes.slice(-2).map(c=>c.action)'), ['add','login']);
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-settings').textContent.includes('TEST-CODE')`));
  assert.equal(await visibleFields(), 0, 'adding an account does not expose extra settings fields');
  assert.match(await evaluate(`document.querySelector('.provider-account-options').textContent`), /Add a third Codex account/);
  await click('[aria-label="Actions for Codex account Work"]');
  await button('Make default');
  await until(() => evaluate(`document.querySelector('[aria-label="Rename Codex account Work"]').closest('.provider-account').querySelector('.provider-account-default')?.textContent === 'Default'`));
  assert.equal(await evaluate(`window.accountView.routing.defaults.codex`), '11111111-1111-4111-8111-111111111111');
  await until(() => evaluate(`document.activeElement.getAttribute('aria-label') === 'Rename Codex account Work'`));
  await click('.provider-account-assignments > summary');
  await text('input[placeholder="github.com/acme"]','github.com/flowbi');
  await select('.provider-account-assignment-content label:last-of-type select','codex:11111111-1111-4111-8111-111111111111');
  await button('Save assignment');
  await until(() => evaluate(`document.querySelector('.provider-account-rule')?.textContent.includes('github.com/flowbi')`));
  assert.equal(await evaluate('window.accountView.routing.rules[0].accountId'),'11111111-1111-4111-8111-111111111111');
  await evaluate('window.failAccounts=true'); await button('Refresh accounts');
  await until(() => evaluate(`document.querySelector('.provider-account-settings [role="alert"]')?.textContent.includes('unavailable')`));
  assert.equal(await evaluate(`document.querySelectorAll('.provider-account').length`),2);
  await evaluate('window.failAccounts=false'); await button('Refresh accounts');
  await until(() => evaluate(`!document.querySelector('.provider-account-settings [role="alert"]')`));
  await call('Emulation.setDeviceMetricsOverride', {width:615,height:630,deviceScaleFactor:1.3,mobile:false});
  await evaluate(`document.querySelector('.settings-scroll').scrollTop=0`);
  assert.equal(await evaluate(`(()=>{const e=document.querySelector('.settings-scroll');return e.scrollWidth<=e.clientWidth+1})()`),true,'narrow zoomed settings must not overflow horizontally');
  assert.equal(await evaluate(`!!document.querySelector('.settings-save-bar')`),false,'account settings do not require restarting Lucid');
  await writeFile(path.join(output,'accounts-desktop.png'), Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate('window.blockWrites=true');
  await button('Rename Codex account Work');
  await text('input[aria-label="Codex account name"]','Office');
  await button('Save name');
  await until(() => evaluate(`document.querySelector('.provider-account-settings').textContent.includes('Account changes require a relay update.')`));
  assert.equal(await evaluate(`document.querySelector('[aria-label="Refresh accounts"]').disabled`), false, 'old relays may still serve passive reads');
  assert.equal(await evaluate(`document.querySelector('.provider-account-option-primary').disabled`), true);
  await evaluate(`window.connectionEvent({type:'connection',connection:{auth:'signed-out',connected:false}})`);
  await until(() => evaluate(`!document.querySelector('.provider-account-settings')`));
  console.log('AI accounts: immediate cards, background sign-in checks, masked identity, hover and keyboard reveal, ordinal labels, assignments, older relay handling and sign-out passed.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
