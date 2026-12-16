/** Exercise AI account settings with synthetic profiles, without native sign-in. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/provider-accounts/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'lucidity-accounts-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css'; import './renderer/settings.css';
const connection = { auth: 'signed-in', account: { id: 'fixture-user' }, connected: true, presence: { daemonConnected: true, readOnly: false, relay: { kinds: ['provider-accounts'], providerAccounts: { login: ['provider','accountId','method'], loginCli: ['provider','accountId'], saveToken: ['accountId','token'] } }, computer: { id: 'fixture-computer', name: 'Test computer' } } };
const config = { chatProvider:'claude', codeProvider:'codex', briefingTime:'08:00', weeklyReview:true, weeklyReviewDay:0, weeklyReviewTime:'18:00', delivery:'stdout', machineName:'Test computer', timezone:null, capabilities:{tasks:false,memory:false,automations:false}, agentMode:'off', shellCwd:'/fixture', repos:[], hasOauthToken:false };
window.accountView = { revision: 0, tokenSupported: true, codexCliLogin: true, accounts: ['claude','codex'].map(provider=>({provider,id:'current',label:'Current computer account',source:'current',status:'unknown'})), routing:{defaults:{claude:'current',codex:'current'},rules:[]},logins:[] };
window.writes=[]; window.failAccounts=false; window.claudeConnected=false; window.codexConnected=false;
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
    if(current.provider==='codex' ? window.codexConnected : window.claudeConnected)Object.assign(current,{status:'signed-in',identity:current.provider+'@example.test',plan:current.provider==='claude'?'Claude Max':undefined});
    else current.status='sign-in-needed';
  }
  if(c.action==='add')v.accounts.push({id:crypto.randomUUID(),provider:c.provider,label:c.label,source:c.directory?'existing':'managed',status:'unknown'});
  if(c.action==='rename')v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId).label=c.label;
  if(c.action==='check' && c.provider==='claude' && !window.claudeConnected)Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'sign-in-needed'});
  else if(c.action==='check')Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'signed-in',identity:'example@example.test'});
  if(c.action==='route'){v.routing=c.routing;v.revision++;}
  if(c.action==='login' || c.action==='loginCli'){
    if(c.action==='login' && c.provider==='codex' && c.accountId==='current') throw Error('Codex requires an isolated profile');
    v.logins=[{id:crypto.randomUUID(),provider:c.provider,accountId:c.accountId,state:'waiting',method:c.action==='loginCli'?'cli':c.method??'signin',
      ...(c.provider==='claude' ? {message:'Finish Claude sign-in in the browser.',url:'https://claude.ai/oauth/authorize',
        output:'Paste code here > sk-ant-fixture-secret'} :
        c.action==='loginCli' ? {message:'Finish Codex sign-in in the browser.',url:'https://auth.openai.com/oauth/authorize?state=fixture'} :
        {message:'Open ChatGPT sign-in and enter this code.',code:'TEST-CODE',url:'https://auth.openai.com/codex/device'}),expiresAt:Date.now()+600000}];
  }
  if(c.action==='cancel')v.logins[0].state='cancelled';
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
    const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
    res.setHeader('Content-Type', mime[path.extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', '--use-mock-keychain', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});

  await until(() => evaluate(`!!document.querySelector('.settings-sidebar nav')`));
  await evaluate(`[...document.querySelectorAll('.settings-sidebar nav button')].find(b=>b.textContent==='AI accounts').click()`);
  await evaluate('window.releaseConnection()');
  await until(() => evaluate('!!window.releaseInspection'));
  assert.equal(await evaluate('window.configReads'), 0);
  await evaluate('window.releaseInspection()');
  const button = label => evaluate(`([...document.querySelectorAll('.settings-page button')]
    .find(b=>b.checkVisibility() && (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})).click()`);
  const field = (selector,value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});
    e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const contains = value => evaluate(`document.querySelector('.provider-account-settings').textContent.includes(${JSON.stringify(value)})`);
  const capture = async name => {
    for (const [size, width, height] of [['normal', 1180, 820], ['narrow', 615, 740]]) {
      await call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:false});
      await evaluate(`document.fonts.ready.then(()=>true)`);
      await until(() => evaluate(`document.querySelector('.settings-sidebar-footer').naturalWidth > 0`));
      assert.equal(await evaluate(`(()=>{const e=document.querySelector('.settings-scroll');return e.scrollWidth<=e.clientWidth+1})()`),true);
      await writeFile(path.join(output,`${name}-${size}.png`), Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
    }
    await call('Emulation.setDeviceMetricsOverride', {width:1180,height:820,deviceScaleFactor:1,mobile:false});
  };
  const complete = email => evaluate(`(() => {
    const login = window.accountView.logins[0];
    Object.assign(window.accountView.accounts.find(a=>a.id===login.accountId && a.provider===login.provider),
      {status:'signed-in', identity:${JSON.stringify(email)},plan:login.provider==='claude'?'Claude Max':'ChatGPT Pro'});
    if(login.accountId==='current') window[login.provider+'Connected']=true;
    login.state = 'complete';
  })()`);
  await until(() => contains('Signed out'));
  assert.deepEqual(await evaluate('window.writes'), []);
  assert.equal(await evaluate(`document.querySelectorAll('.provider-inline-account .run-command-button').length`), 1);
  assert.equal(await evaluate(`document.querySelector('.provider-inline-form') === null`), true);
  await capture('claude-first-use');
  await button('Run claude auth login --claudeai');
  await until(() => contains('Claude is waiting for an authorization code.'));
  assert.deepEqual(await evaluate('window.writes.at(-1)'), {action:'login', provider:'claude', accountId:'current'});
  assert.equal(await contains('sk-ant-fixture-secret'), false);
  await capture('claude-guided');
  await field('input[type=password]', 'test-authorization-code');
  await button('Send code');
  await until(() => contains('Code sent.'));
  assert.equal(await evaluate('window.writes.at(-1).data'), 'test-authorization-code\r');
  await evaluate(`window.accountView.logins[0].state='expired'; window.accountView.logins[0].message='Try again.'`);
  await until(() => contains('Try sign-in again'));
  await button('Try sign-in again');
  await until(() => contains('Claude is waiting for an authorization code.'));
  await complete('personal@example.test');
  await until(() => contains('p•••@example.test'));
  assert.equal(await evaluate(`document.querySelector('.provider-account-login') === null`), true);
  assert.equal(await contains('personal@example.test'), false);
  await capture('claude-success');
  await button('Sign in to another account');
  await field('.provider-add-account input', 'Work Claude');
  assert.equal(await evaluate(`document.querySelectorAll('.provider-add-account input').length`), 1);
  await button('Continue');
  await until(() => evaluate(`window.writes.at(-1)?.action==='add'`));
  assert.equal(await evaluate(`!document.querySelector('.provider-account-login')`), true);
  await evaluate(`[...document.querySelectorAll('.provider-inline-account')].find(row=>row.textContent.includes('Work Claude')).querySelector('.run-command-button').click()`);
  await until(() => contains('Claude is waiting for an authorization code.'));
  assert.deepEqual(await evaluate('window.writes.slice(-2).map(c=>c.action)'), ['add','login']);
  await capture('claude-secondary');
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-login')`));

  await button('Codex');
  await until(() => contains('Run codex login'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.provider-login-methods button')].find(b=>b.textContent==='CLI').getAttribute('aria-pressed')`), 'true');
  await capture('codex-first-use');
  await button('Run codex login');
  await until(() => contains('Open Codex sign-in'));
  assert.deepEqual(await evaluate(`window.writes.at(-1)`), {action:'loginCli',provider:'codex',accountId:'current'});
  assert.equal(await contains('TEST-CODE'), false);
  await capture('codex-guided');
  await complete('codex@example.test');
  await until(() => contains('c•••@example.test'));
  assert.equal(await contains('ChatGPT Pro'), true);
  assert.equal(await evaluate(`document.querySelector('.provider-account-login') === null`), true);
  assert.equal(await evaluate(`window.accountView.routing.defaults.codex`), 'current');
  await capture('codex-success');
  await button('Sign in to another account');
  await field('.provider-add-account input', 'Work Codex');
  await button('Continue');
  await until(() => evaluate(`window.writes.at(-1)?.action==='add'`));
  assert.equal(await evaluate(`!document.querySelector('.provider-account-login')`), true);
  await button('Run codex login');
  await until(() => contains('Open Codex sign-in'));
  assert.equal(await evaluate(`window.writes.at(-1).action`), 'loginCli');
  assert.notEqual(await evaluate(`window.writes.at(-1).accountId`), 'current');
  await capture('codex-secondary');
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-login')`));
  await button('ChatGPT device code');
  await button('Sign in with ChatGPT');
  await until(() => contains('TEST-CODE'));
  assert.equal(await evaluate(`window.writes.at(-1).action`), 'login');
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-login')`));
  await button('More options for Work Codex');
  await button('Manage account');
  await until(() => evaluate(`[...document.querySelectorAll('.account-dialog h3')].some(e=>e.textContent==='Used for')`));
  await field('.account-dialog input[placeholder="github.com/acme"]', 'github.com/fixture');
  await button('Assign');
  await until(() => evaluate('window.accountView.routing.rules[0]?.target === "github.com/fixture"'));
  await button('Done');

  await evaluate('window.failAccounts=true');
  await button('Refresh accounts');
  await until(() => contains('Fixture computer unavailable'));
  assert.equal(await evaluate(`document.querySelectorAll('.provider-inline-account').length`),2);
  await evaluate('window.failAccounts=false');
  await button('Refresh accounts');
  await until(() => evaluate(`!document.querySelector('.provider-account-settings [role="alert"]')`));
  await evaluate('window.accountView.codexCliLogin = false');
  await button('Refresh accounts');
  await button('CLI');
  await until(() => contains('Update Lucidity on the paired computer to use Codex CLI sign-in.'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.run-command-button')].every(button=>button.disabled)`), true);
  await button('Claude Code');
  await button('More options for Claude account 1');
  await button('Run claude setup-token');
  await until(() => contains('Claude is waiting for an authorization code.'));
  assert.equal(await evaluate(`window.writes.at(-1).method`), 'token');
  await button('Cancel sign-in');
  await evaluate(`window.connectionEvent({type:'connection',connection:{auth:'signed-out',connected:false}})`);
  await until(() => evaluate(`!document.querySelector('.provider-account-settings')`));
  console.log('AI accounts: both CLI sign-ins, isolated profiles, separate device code, token options, capability gating, privacy, routing, and responsive layouts passed.');
} finally {
  socket?.close();
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await exited;
  }
  server.close();
  await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200});
}
