/** Exercise AI account settings with synthetic profiles, without native sign-in. */
import { build } from 'esbuild';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const vite = process.argv.includes('--vite');
const output = path.resolve(root, '../../.context/provider-accounts', vite ? 'vite' : 'browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'lucidity-accounts-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css';
const connection = { auth: 'signed-in', account: { id: 'fixture-user' }, connected: true, presence: { daemonConnected: true, readOnly: false, relay: { kinds: ['provider-accounts'], providerAccounts: { login: ['provider','accountId','method'], loginCli: ['provider','accountId'], saveToken: ['accountId','token'], routeExclusive: ['revision','routing'] } }, computer: { id: 'fixture-computer', name: 'Test computer' } } };
const config = { chatProvider:'claude', codeProvider:'codex', briefingTime:'08:00', weeklyReview:true, weeklyReviewDay:0, weeklyReviewTime:'18:00', delivery:'stdout', machineName:'Test computer', timezone:null, capabilities:{tasks:false,memory:false,automations:false}, agentMode:'off', shellCwd:'/fixture', repos:[], hasOauthToken:false };
window.accountView = { revision: 0, tokenSupported: true, codexCliLogin: true, exclusiveSupported: true, accounts: ['claude','codex'].map(provider=>({provider,id:'current',label:'Current computer account',source:'current',status:'unknown'})), routing:{defaults:{claude:'current',codex:'current'},rules:[]},logins:[] };
window.writes=[]; window.failAccounts=false; window.claudeConnected=false; window.codexConnected=false;
window.configReads=0;
window.advertiseExclusiveRouting = supported => {
  if(supported) connection.presence.relay.providerAccounts.routeExclusive=['revision','routing'];
  else delete connection.presence.relay.providerAccounts.routeExclusive;
  window.connectionEvent({type:'connection', connection:structuredClone(connection)});
};
const connectionReady = new Promise(resolve => { window.releaseConnection = resolve; });
Object.defineProperty(navigator, 'clipboard', { value: { async writeText(value) { window.copiedCommand = value; } } });
window.lucidityCode = { platform:'darwin', subscribe(listener){ window.connectionEvent=listener; return ()=>{}; }, async request(method,input){
 if(method==='connection'){ await connectionReady; return connection; }
 if(method==='computerSettings'){ window.configReads++; return {computerId:'fixture-computer',config}; }
 if(method==='providerAccounts'){
  if(window.failAccounts)throw Error('Fixture computer unavailable');
  const c=input.command, v=window.accountView;
  if(c.action==='list' && window.failNextAccountList){
    window.failNextAccountList=false;
    throw Error('Fixture account reload failed');
  }
  if(c.action!=='list'){
    if(window.blockWrites)throw Error('This action is not supported by the connected relay.');
    window.writes.push(c);
  }
  if(c.inspectCurrent && !window.inspectionStarted){
    window.inspectionStarted=true;
    await new Promise(resolve => { window.releaseInspection = resolve; });
  }
  if(c.inspectCurrent && window.pauseInspection){
    await new Promise(resolve => { window.finishPausedInspection = resolve; });
  }
  if(c.action==='list' && c.inspectCurrent)for(const current of v.accounts.filter(a=>a.id==='current')){
    if(current.provider==='codex' ? window.codexConnected : window.claudeConnected)Object.assign(current,{status:'signed-in',identity:current.provider+'@example.test',plan:current.provider==='claude'?'Claude Max':undefined});
    else current.status='sign-in-needed';
  }
  if(c.action==='add')v.accounts.push({id:crypto.randomUUID(),provider:c.provider,label:c.label,source:c.directory?'existing':'managed',status:'unknown'});
  if(c.action==='rename')v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId).label=c.label;
  if(c.action==='check' && (window.failLinkedCheck || (c.provider==='claude' && !window.claudeConnected)))Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'sign-in-needed'});
  else if(c.action==='check')Object.assign(v.accounts.find(a=>a.provider===c.provider&&a.id===c.accountId),{status:'signed-in',identity:'example@example.test'});
  if(c.action==='route' || c.action==='routeExclusive'){
    if(window.delayRoute){
      window.delayRoute=false;
      const error=await new Promise(resolve => { window.finishRoute=resolve; });
      window.finishRoute=undefined;
      if(error)throw Error(error);
    }
    if(c.revision!==v.revision)throw Error('Accounts changed on another device. Reload before saving.');
    v.routing=c.routing;v.revision++;
  }
  if(c.action==='remove')v.accounts=v.accounts.filter(a=>a.provider!==c.provider||a.id!==c.accountId);
  if(c.action==='clearToken'){
    const account=v.accounts.find(a=>a.provider==='claude'&&a.id===c.accountId);
    delete account.tokenSavedAt; delete account.tokenStorage; delete account.tokenExpiresAt;
    account.status='sign-in-needed';
  }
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
window.settingsCloseCount=0;
createRoot(document.getElementById('root')).render(<SettingsPage onClose={()=>{window.settingsCloseCount++}} />);
`;
// The unrelated hidden Appearance pane loads Monaco workers through Vite.
// Keep this fixture on the production Settings shell and AI accounts pane.
const plugins = [{ name: 'omit-appearance-preview', setup(builder) {
  builder.onResolve({ filter: /^\.\/AppearanceSettings$/ }, () => ({ path: 'appearance', namespace: 'fixture' }));
  builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export function AppearanceSettings() { return null; }' }));
} }];
let server, viteServer, port;
if (vite) {
  const entry = '/__provider-accounts-fixture.tsx';
  const entryPath = path.join(root, 'renderer', entry);
  const appearance = '\0fixture-appearance';
  viteServer = await createViteServer({
    configFile: path.join(root, 'vite.config.ts'),
    root: path.join(root, 'renderer'),
    cacheDir: path.join(output, 'vite-cache'),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'provider-accounts-fixture',
      enforce: 'pre',
      resolveId(id) {
        if (id === entry) return entryPath;
        if (id === './AppearanceSettings') return appearance;
      },
      load(id) {
        if (id === entryPath) return fixture.replaceAll('./renderer/', './');
        if (id === appearance) return 'export function AppearanceSettings() { return null; }';
      },
      configureServer({ middlewares, transformIndexHtml }) {
        middlewares.use(async (req, res, next) => {
          if (req.url !== '/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end(await transformIndexHtml('/', `<html data-theme="dark"><head></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`));
        });
      },
    }],
  });
  await viteServer.listen();
  port = viteServer.httpServer.address().port;
} else {
  await build({ plugins, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, bundle: true, jsx: 'automatic', outfile: path.join(output, 'fixture.js'), platform: 'browser', format: 'esm', loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file' } });
  server = createServer(async (req, res) => {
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
  port = server.address().port;
}
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', '--use-mock-keychain', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const until = async check => { for (let i = 0; i < 200; i++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 50)); } throw Error('Browser check timed out'); };
let socket;
try {
  const chromePort = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return null; } });
  const page = (await (await fetch(`http://127.0.0.1:${chromePort}/json/list`)).json()).find(p => p.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0; const pending = new Map();
  socket.onmessage = ({data}) => { const result = JSON.parse(data), request = pending.get(result.id); if (request) { pending.delete(result.id); result.error ? request.reject(result.error) : request.resolve(result.result); } };
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, {resolve, reject}); socket.send(JSON.stringify({id, method, params})); });
  const evaluate = async expression => { const r = await call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await call('Emulation.setDeviceMetricsOverride', {width: 1180, height: 820, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${port}`});

  await until(() => evaluate(`!!document.querySelector('.settings-sidebar nav')`));
  if (vite) {
    const order = await evaluate(`[...document.querySelectorAll('style[data-vite-dev-id]')].map(style => style.dataset.viteDevId)`);
    const accounts = order.findIndex(file => file.endsWith('/provider-accounts.css'));
    assert.ok(accounts >= 0 && accounts < order.findIndex(file => file.endsWith('/settings.css')),
      'Vite loads AI accounts styles before Settings styles');
  }
  await evaluate(`[...document.querySelectorAll('.settings-sidebar nav button')].find(b=>b.textContent==='AI accounts').click()`);
  await evaluate('window.releaseConnection()');
  await until(() => evaluate('!!window.releaseInspection'));
  assert.equal(await evaluate('window.configReads'), 0);
  await evaluate('window.releaseInspection()');
  const button = label => evaluate(`([...document.querySelectorAll('.settings-page button')]
    .find(b=>b.checkVisibility() && (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})).click()`);
  const clickAt = async selector => {
    const point = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      const { x, y, width, height } = element.getBoundingClientRect();
      const point = { x: x + width / 2, y: y + height / 2 };
      return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
    })()`);
    assert.ok(point, `${selector} is visible and can receive a pointer click`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  };
  const field = (selector,value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});
    e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const contains = value => evaluate(`document.querySelector('.provider-account-settings').textContent.includes(${JSON.stringify(value)})`);
  const capture = async (name, check) => {
    for (const [size, width, height] of [['normal', 1180, 820], ['narrow', 615, 740]]) {
      await call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:false});
      await evaluate(`document.fonts.ready.then(()=>true)`);
      await until(() => evaluate(`document.querySelector('.settings-sidebar-footer').naturalWidth > 0`));
      assert.equal(await evaluate(`(()=>{const e=document.querySelector('.settings-scroll');return e.scrollWidth<=e.clientWidth+1})()`),true);
      await writeFile(path.join(output,`${name}-${size}.png`), Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
      await check?.();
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
  await until(() => contains('Sign in to Claude Code'));
  assert.equal(await evaluate(`!!document.querySelector('.provider-account-default, .provider-account-open')`), false);
  assert.equal(await contains('Test computer · Connected'), true);
  assert.equal(await contains('Link existing profile'), true);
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
  await until(() => contains('Sign-in timed out.'));
  assert.equal(await contains('Open Claude sign-in'), false, 'expired sign-in hides the old link');
  await button('Run claude auth login --claudeai');
  await until(() => contains('Claude is waiting for an authorization code.'));
  await complete('personal@example.test');
  await until(() => contains('p•••@example.test'));
  assert.equal(await evaluate(`document.querySelector('.provider-account-login') === null`), true);
  assert.equal(await contains('personal@example.test'), false);
  assert.equal(await contains('Connected account'), true);
  assert.equal(await evaluate(`document.querySelectorAll('.provider-saved-accounts .provider-account-avatar').length`), 1);
  await capture('claude-success');
  await evaluate('window.claudeConnected=false');
  await button('Refresh accounts');
  await until(() => contains('Saved account'));
  assert.equal(await evaluate(`document.querySelector('.provider-saved-accounts .provider-account-status').textContent`), 'Signed out');
  assert.equal(await evaluate(`!!document.querySelector('.provider-saved-accounts .provider-account-default')`), true);
  assert.equal(await contains('Assigned work paused'), false, 'an unassigned signed-out account has no paused work');
  await capture('claude-saved-signed-out');
  await evaluate('window.claudeConnected=true');
  await button('Refresh accounts');
  await until(() => contains('Connected account'));
  const writesBeforeDraft = await evaluate('window.writes.length');
  await button('Add another account');
  await until(() => evaluate(`!!document.querySelector('.provider-name-first input')`));
  assert.equal(await evaluate(`document.querySelector('.provider-name-first .run-command-button').disabled`), true);
  await button('Cancel');
  assert.equal(await evaluate('window.writes.length'), writesBeforeDraft);
  await button('Add another account');
  await field('.provider-name-first input', 'Work');
  assert.equal(await evaluate(`document.querySelectorAll('.provider-name-first input').length`), 1);
  await capture('claude-name-first');
  await until(() => evaluate(`!!document.querySelector('.provider-pending-signin')`));
  assert.notEqual(await evaluate('window.writes.at(-1).action'), 'add', 'naming a draft does not create a profile');
  assert.equal(await evaluate(`!document.querySelector('.provider-account-login')`), true);
  await button('Run claude auth login --claudeai');
  await until(() => contains('Claude is waiting for an authorization code.'));
  assert.deepEqual(await evaluate('window.writes.slice(-2).map(c=>c.action)'), ['add','login']);
  await capture('claude-secondary');
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-login')`));

  await evaluate('window.failLinkedCheck=true');
  await button('More options for Personal');
  await button('Link an existing profile');
  await field('.provider-add-account input:first-child', 'Linked Claude');
  await field('.provider-add-account label:nth-child(2) input', '/fixture/claude');
  await button('Link profile');
  await until(() => contains('Unverified profiles (1)'));
  await evaluate(`document.querySelector('.provider-unverified summary').click()`);
  await button('Open Linked Claude details');
  await button('Account actions');
  const defaultActionDisabled = () => evaluate(`[...document.querySelectorAll('.provider-account-detail button')]
    .find(button=>button.checkVisibility()&&button.textContent.trim()==='Make default')?.disabled`);
  assert.equal(await defaultActionDisabled(), true, 'a failed linked profile cannot become the default');
  assert.equal(await contains('Add assignment'), false, 'an unverified profile cannot receive assignments');
  await capture('unverified-account-actions');
  await evaluate('window.failLinkedCheck=false');
  await button('Check sign-in');
  await until(() => contains('e•••@example.test'));
  await button('Back to AI accounts');
  await evaluate(`window.pauseInspection=true; window.finishPausedInspection=undefined`);
  await button('Refresh accounts');
  await until(() => evaluate(`!!window.finishPausedInspection`));
  await button('Open Linked Claude details');
  await button('Account actions');
  assert.equal(await defaultActionDisabled(), false, 'verification makes the action available');
  await button('Make default');
  await evaluate(`
    window.accountView.accounts.find(account=>account.label==='Linked Claude').status='sign-in-needed';
    window.pauseInspection=false;
    window.finishPausedInspection();
  `);
  await until(() => contains('Check this account’s sign-in before making it the default.'));
  assert.equal(await defaultActionDisabled(), true, 'confirmation rechecks sign-in after refresh');
  assert.equal(await evaluate('window.accountView.routing.defaults.claude'), 'current');
  await button('Cancel');
  await button('Account actions');
  await button('Disconnect');
  await button('Disconnect');
  await until(() => evaluate(`!window.accountView.accounts.some(account=>account.label==='Linked Claude')`));

  await button('Codex');
  await until(() => contains('Run codex login'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.provider-login-methods button')].find(b=>b.textContent==='CLI').getAttribute('aria-pressed')`), 'true');
  assert.equal(await contains('Sign in to Codex'), true);
  assert.equal(await evaluate(`!!document.querySelector('.provider-account-default, .provider-account-open')`), false);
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
  await button('Add another account');
  await field('.provider-name-first input', 'Work');
  await until(() => evaluate(`!!document.querySelector('.provider-pending-signin')`));
  assert.notEqual(await evaluate('window.writes.at(-1).action'), 'add', 'naming a draft does not create a profile');
  assert.equal(await evaluate(`!document.querySelector('.provider-account-login')`), true);
  await capture('codex-name-first');
  await button('Run codex login');
  await until(() => contains('Open Codex sign-in'));
  assert.equal(await evaluate(`window.writes.at(-1).action`), 'loginCli');
  assert.notEqual(await evaluate(`window.writes.at(-1).accountId`), 'current');
  await capture('codex-secondary');
  await button('Cancel sign-in');
  await until(() => evaluate(`!document.querySelector('.provider-account-login')`));
  await button('Add another account');
  await field('.provider-name-first input', 'Work');
  await button('ChatGPT device code');
  await button('Get device code');
  await until(() => contains('TEST-CODE'));
  assert.equal(await evaluate(`window.writes.at(-1).action`), 'login');
  const pendingProfile = await evaluate('window.writes.at(-1).accountId');
  await evaluate(`window.accountView.logins[0].state='expired'`);
  await until(() => contains('Sign-in attempt'));
  assert.equal(await evaluate(`document.querySelector('.provider-pending-signin [aria-pressed="true"]').textContent`), 'ChatGPT device code');
  assert.equal(await contains('TEST-CODE'), false);
  await capture('codex-timed-out-draft');
  assert.equal(await contains('Assigned work paused'), false, 'an expired draft has no assigned work');
  await button('Get device code');
  await until(() => contains('TEST-CODE'));
  assert.equal(await evaluate('window.writes.at(-1).accountId'), pendingProfile);
  await complete('work@example.test');
  await until(() => contains('w•••@example.test'));
  const standardHeaderHeight = await evaluate(`document.querySelector('.settings-titlebar').getBoundingClientRect().height`);
  await button('Open Work details');
  assert.equal(await evaluate(`!document.querySelector('.provider-account-tabs')`), true);
  await capture('account-details-header', async () => {
    const height = await evaluate(`document.querySelector('.settings-titlebar').getBoundingClientRect().height`);
    assert.equal(height, standardHeaderHeight, 'Account details keeps the standard Settings titlebar height');
    const closeCount = await evaluate('window.settingsCloseCount');
    await clickAt('.settings-titlebar .settings-back');
    assert.equal(await evaluate('window.settingsCloseCount'), closeCount + 1, 'the Settings Back button calls onClose');
  });
  await clickAt('.provider-detail-nav .provider-account-back');
  await until(() => evaluate(`!!document.querySelector('.provider-account-tabs')`));
  await button('Open Work details');
  const actionsTrigger = '.provider-detail-actions .popover-trigger';
  const menuIsOpen = () => evaluate(`document.querySelector('${actionsTrigger}').getAttribute('aria-expanded') === 'true'`);
  const writesBeforeMenu = await evaluate('window.writes.length');
  await clickAt(actionsTrigger);
  await until(menuIsOpen);
  await capture('account-details-menu', async () => {
    const layout = await evaluate(`(() => {
      const button = document.querySelector('${actionsTrigger}');
      const label = document.createRange();
      label.selectNode([...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.includes('Account actions')));
      const lines = [...label.getClientRects()];
      const trigger = button.getBoundingClientRect();
      const icon = button.querySelector('svg').getBoundingClientRect();
      const status = document.querySelector('.provider-detail-identity .provider-account-status').getBoundingClientRect();
      const menu = document.querySelector('.provider-detail-actions [role="dialog"]').getBoundingClientRect();
      const insideTrigger = rect => rect.left >= trigger.left && rect.right <= trigger.right
        && rect.top >= trigger.top && rect.bottom <= trigger.bottom;
      return { lines: lines.length, fits: lines.every(insideTrigger) && insideTrigger(icon) && icon.width > 0,
        aboveStatus: trigger.bottom <= status.top,
        menuVisible: menu.width > 0 && menu.height > 0 && menu.left >= 0 && menu.right <= innerWidth
          && menu.top >= 0 && menu.bottom <= innerHeight };
    })()`);
    assert.deepEqual(layout, { lines: 1, fits: true, aboveStatus: true, menuVisible: true },
      'the full Account actions label and chevron fit above the sign-in status and the menu stays in view');
    await clickAt('.provider-detail-actions .provider-account-more-options button:first-child');
    await until(() => evaluate(`!!document.querySelector('.provider-account-detail input[maxlength="60"]')`));
    await clickAt('.provider-detail-nav .provider-account-back');
    await clickAt(actionsTrigger);
    await until(menuIsOpen);
  });
  await clickAt(actionsTrigger);
  await until(async () => !(await menuIsOpen()));
  assert.equal(await evaluate('window.writes.length'), writesBeforeMenu, 'opening the menu and leaving Rename do not write');
  await button('Add assignment');
  await clickAt('.provider-assignment-step .provider-account-back');
  await until(() => contains('Assignments'));
  await button('Add assignment');
  await field('.provider-assignment-form input', 'github.com/fixture');
  const assignmentLayout = () => evaluate(`[innerWidth, ...[
    '.provider-assignment-form h3', '.provider-assignment-form input',
    '.provider-assignment-form .quiet-button', '.provider-assignment-form [type="submit"]',
  ].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON())]`);
  const readyLayouts = new Map();
  await capture('assignment-ready', async () => {
    const [width, ...bounds] = await assignmentLayout();
    readyLayouts.set(width, bounds);
  });
  const beforeAssignment = await evaluate('window.writes.length');
  const delayAssignment = async () => {
    await evaluate('window.delayRoute=true');
    await button('Save assignment');
    await until(() => evaluate('!!window.finishRoute'));
  };
  await delayAssignment();
  await capture('assignment-saving', async () => {
    assert.deepEqual(await evaluate(`(() => {
      const form = document.querySelector('.provider-assignment-form');
      const submit = form.querySelector('[type="submit"]');
      return {
        label: submit.querySelector('[aria-hidden="true"]')?.textContent,
        status: form.querySelector('[role="status"]')?.textContent,
        spinnerCount: form.closest('.provider-account-detail').querySelectorAll('.spin').length,
        spinnerInButton: !!submit.querySelector('.spin'),
        allControlsDisabled: [...form.elements].every(control => control.disabled)
          && form.closest('.provider-assignment-step').querySelector('.provider-account-back').disabled,
        sharedActivity: !!document.querySelector('.provider-account-activity'),
      };
    })()`), { label: 'Saving…', status: 'Saving assignment…', spinnerCount: 1, spinnerInButton: true,
      allControlsDisabled: true, sharedActivity: false });
    const [width, ...bounds] = await assignmentLayout();
    assert.deepEqual(bounds, readyLayouts.get(width), 'the pending save keeps the form and both actions in place');
  });
  await evaluate(`document.querySelector('.provider-assignment-form').requestSubmit()`);
  assert.equal(await evaluate('window.writes.length'), beforeAssignment + 1, 'another submit cannot write while saving');
  await evaluate(`window.finishRoute('Fixture could not save this assignment.')`);
  await until(() => contains('Fixture could not save this assignment.'));
  assert.equal(await evaluate(`document.querySelector('.provider-assignment-form input').value`), 'github.com/fixture');
  assert.equal(await evaluate(`document.querySelector('.provider-assignment-submit').disabled`), false);
  await delayAssignment();
  assert.equal(await evaluate('window.writes.length'), beforeAssignment + 2, 'retry sends exactly one new write');
  await evaluate('window.finishRoute()');
  await until(() => contains('Current and future repositories inherit this assignment.'));
  await capture('ordinary-assignment');

  await button('Back to AI accounts');
  const beforeWorkRecovery = await evaluate('window.writes.length');
  const savedRouting = await evaluate('window.accountView.routing');
  await evaluate(`window.accountView.logins=[]; window.accountView.accounts.find(account=>account.id===${JSON.stringify(pendingProfile)}).status='unknown'`);
  await button('Refresh accounts');
  await until(() => contains('Status unavailable'));
  assert.equal(await contains('Assigned work paused'), false, 'an assigned account with unknown status has no confirmed interruption');
  await evaluate(`window.accountView.accounts.find(account=>account.id===${JSON.stringify(pendingProfile)}).status='sign-in-needed'`);
  await button('Refresh accounts');
  await until(() => contains('Signed out · Assigned work paused'));
  assert.equal(await evaluate(`document.querySelector('.provider-account-group-heading h3').textContent`), 'Accounts');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.provider-saved-accounts .provider-account-open')].map(card=>[
    card.querySelector('strong').textContent, card.querySelector('[role="status"]').textContent,
  ])`), [['Personal', 'Signed in'], ['Work', 'Signed out · Assigned work paused']]);
  await button('CLI');
  assert.equal(await evaluate('window.writes.length'), beforeWorkRecovery, 'display and refresh never change assignments');
  await capture('codex-work-assigned-signed-out');
  await button('Run codex login for Work');
  await until(() => contains('Open Codex sign-in'));
  assert.equal(await contains('Assigned work paused'), false, 'an in-progress sign-in has its own status');
  assert.deepEqual(await evaluate(`window.writes.slice(${beforeWorkRecovery})`),
    [{ action: 'loginCli', provider: 'codex', accountId: pendingProfile }]);
  assert.deepEqual(await evaluate('window.accountView.routing'), savedRouting, 'retry never reassigns Work’s repositories');
  await complete('work@example.test');
  await until(() => evaluate(`document.querySelector('.provider-account-group-heading h3').textContent==='Connected accounts'`));
  await button('Claude Code');
  await evaluate(`window.accountView.accounts.push({id:crypto.randomUUID(),provider:'claude',label:'Another Claude',source:'managed',status:'signed-in',identity:'other@example.test'})`);
  await button('Refresh accounts');
  await until(() => contains('Another Claude'));
  await evaluate(`window.pauseInspection=true; window.finishPausedInspection=undefined`);
  await button('Refresh accounts');
  await until(() => evaluate(`!!window.finishPausedInspection`));
  await button('Open Personal details');
  await button('Add assignment');
  await evaluate(`
    window.accountView.accounts=window.accountView.accounts.filter(account=>account.label!=='Another Claude');
    window.accountView.revision++;
    window.pauseInspection=false;
    window.finishPausedInspection();
  `);
  await until(() => contains('Accounts changed. Go back'));
  await button('Back to assignments');
  await button('Add assignment');
  await button('Repository');
  await field('.provider-assignment-form input', 'github.com/fixture/notes');
  await capture('single-claude-assignment');
  await button('Save assignment');
  await until(() => evaluate(`window.accountView.routing.rules.some(rule=>rule.provider==='claude'&&rule.target==='github.com/fixture/notes')`));
  await button('Remove assignment');
  await button('Remove assignment');
  await until(() => evaluate(`!window.accountView.routing.rules.some(rule=>rule.provider==='claude')`));
  await button('Back to AI accounts');
  await button('Codex');
  await button('Open Personal details');
  await button('Add assignment');
  await button('Repository');
  await field('.provider-assignment-form input', 'github.com/fixture/discard');
  const writesBeforeCancel = await evaluate('window.writes.length');
  assert.equal(await evaluate(`[...document.querySelectorAll('.provider-assignment-form button')].find(button=>button.textContent==='Cancel').type`), 'button');
  await button('Cancel');
  await until(() => evaluate(`!document.querySelector('.provider-assignment-form')`));
  assert.equal(await evaluate('window.writes.length'), writesBeforeCancel, 'Cancel never submits a valid assignment');
  await button('Add assignment');
  await button('Repository');
  await field('.provider-assignment-form input', 'github.com/fixture/notes');
  await button('Save assignment');
  await until(() => contains('Overrides Work'));
  await button('Back to AI accounts');
  await button('Open Work details');
  assert.equal(await contains('Repository override · Personal'), true);
  await capture('ordinary-with-overrides');
  const writesBeforeOverrideReview = await evaluate('window.writes.length');
  await button('Review');
  await until(() => contains('This repository will inherit Work'));
  await capture('override-review');
  await button('Cancel');
  assert.equal(await evaluate('window.writes.length'), writesBeforeOverrideReview);
  await evaluate('window.advertiseExclusiveRouting(false)');
  await until(() => evaluate(`![...document.querySelectorAll('.provider-detail-section button')].some(button=>button.textContent==='Make exclusive')`));
  await evaluate('window.advertiseExclusiveRouting(true)');
  await until(() => contains('Make exclusive'));
  await button('Account actions');
  await button('Make default');
  assert.equal(await contains('Existing assignments and pinned conversations keep their accounts.'), true);
  await button('Make default');
  await until(() => contains('Default'));
  await button('Make exclusive');
  await until(() => contains('Exclusivity for github.com/fixture is pending.'));
  assert.equal(await evaluate(`document.querySelector('.provider-assignment-step .primary-button').disabled`), true);
  assert.equal(await evaluate(`document.querySelector('.provider-pending-badge').textContent`), 'Pending');
  await capture('exclusive-conflict');
  await button('Clear rule');
  assert.equal(await evaluate(`document.querySelector('.provider-assignment-step .primary-button').disabled`), true, 'a default replacement must be chosen');
  const choosePersonal = () => evaluate(`(()=>{ const select = document.querySelector('.provider-default-select select');
    select.value='current'; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await choosePersonal();
  await button('Review changes');
  assert.equal(await contains('Only Work · Codex can run'), true);
  assert.equal(await contains('blocked everywhere else'), true);
  assert.equal(await evaluate('window.writes.at(-1).action'), 'route', 'review does not save');
  await button('Cancel');
  assert.equal(await evaluate('window.accountView.routing.rules.length'), 2, 'cancelling conflict review preserves existing rules');
  await button('Make exclusive');
  await button('Clear rule');
  await choosePersonal();
  await button('Review changes');
  await capture('exclusive-confirmation');
  await evaluate('window.accountView.revision++; window.failNextAccountList=true');
  await button('Make exclusive');
  const staleError = 'Accounts changed on another device. Reload before saving.';
  await until(() => contains(staleError));
  assert.equal(await contains('Accounts changed. Go back'), false, 'failed reload preserves the original error');
  await button('Make exclusive');
  await until(() => contains('Accounts changed. Go back'));
  assert.equal(await contains(staleError), false, 'successful reload replaces the stale write error');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.provider-account-detail [role="status"], .provider-account-detail [role="alert"]')]
    .map(node=>node.textContent.trim()).filter(text=>text.startsWith('Accounts changed'))`),
  ['Accounts changed. Go back and review the current assignments before saving.']);
  assert.equal(await evaluate(`document.querySelector('.provider-assignment-step .primary-button').disabled`), true);
  assert.equal(await evaluate(`window.accountView.routing.rules.length===2 && !window.accountView.routing.rules.some(rule=>rule.exclusive)`), true,
    'a rejected stale revision leaves rules unchanged');
  await capture('stale-exclusive-review');
  const writesAfterStaleReview = await evaluate('window.writes.length');
  await button('Back to assignments');
  assert.equal(await evaluate('window.writes.length'), writesAfterStaleReview, 'returning to the updated assignments never writes');
  await button('Make exclusive');
  await button('Clear rule');
  await choosePersonal();
  await button('Review changes');
  await evaluate('window.delayRoute=true');
  await button('Make exclusive');
  await until(() => evaluate('!!window.finishRoute'));
  assert.equal(await evaluate(`document.querySelector('.provider-account-activity[role="status"]').textContent`),
    'Saving exclusive assignment…', 'exclusivity keeps its existing progress message');
  await evaluate('window.finishRoute()');
  await until(() => contains('Remove exclusivity'));
  assert.deepEqual(await evaluate(`window.accountView.routing.rules.map(rule=>[rule.target,rule.exclusive])`), [['github.com/fixture',true]]);
  assert.equal(await evaluate('window.writes.at(-1).action'), 'routeExclusive');
  assert.equal(await evaluate('window.accountView.routing.defaults.codex'), 'current');
  assert.equal(await evaluate(`!!document.querySelector('.provider-pending-badge')`), false);
  await capture('exclusive-active');
  await button('Remove exclusivity');
  assert.equal(await contains('stays assigned to this organization'), true);
  await button('Remove exclusivity');
  await until(() => contains('Current and future repositories inherit this assignment.'));
  assert.equal(await evaluate('window.accountView.routing.rules[0].exclusive'), undefined);
  await button('Back to AI accounts');

  await evaluate('window.failAccounts=true');
  await button('Refresh accounts');
  await until(() => contains('Fixture computer unavailable'));
  assert.equal(await evaluate(`document.querySelectorAll('.provider-inline-account').length`),2);
  await evaluate('window.failAccounts=false');
  await button('Refresh accounts');
  await until(() => evaluate(`!document.querySelector('.provider-account-settings [role="alert"]')`));
  await evaluate('window.accountView.codexCliLogin = false');
  await button('Refresh accounts');
  await evaluate(`window.codexConnected=false; window.accountView.accounts.find(a=>a.provider==='codex'&&a.id==='current').identity=undefined`);
  await button('Refresh accounts');
  await until(() => contains('Update Lucidity on the paired computer to use Codex CLI sign-in.'));
  assert.equal(await evaluate(`[...document.querySelectorAll('.run-command-button')].every(button=>button.disabled)`), true);
  await button('Claude Code');
  await button('More options for Personal');
  await button('Run claude setup-token');
  await until(() => contains('Claude is waiting for an authorization code.'));
  assert.equal(await evaluate(`window.writes.at(-1).method`), 'token');
  await evaluate(`window.accountView.logins[0].state='failed'; window.accountView.logins[0].message='Replacement did not complete.'`);
  await until(() => contains('The existing sign-in is still active.'));
  assert.equal(await evaluate(`document.querySelector('.provider-inline-account .provider-account-status').textContent`), 'Signed in');
  await capture('failed-replacement-keeps-sign-in');
  await evaluate(`Object.assign(window.accountView.accounts.find(a=>a.provider==='claude'&&a.id==='current'),{tokenSavedAt:Date.now(),tokenStorage:'keychain'})`);
  await button('Refresh accounts');
  await button('Open Personal details');
  await button('Account actions');
  await button('Manage token');
  await capture('token-management');
  await button('Remove token');
  await clickAt('.provider-detail-nav .provider-account-back');
  await until(() => contains('Token management'));
  await button('Remove token');
  await capture('token-removal');
  await button('Remove token');
  await until(() => contains('No saved token.'));
  assert.equal(await evaluate('window.writes.at(-1).action'), 'clearToken');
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
  await viteServer?.close();
  server?.close();
  await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200});
}
