// Browser fixture for Desktop Code and the shared mobile status rows.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(desktop, '../../.context/code-connection-indicators');
const profile = await mkdtemp(join(tmpdir(), 'code-connection-chrome-'));
await mkdir(output, { recursive: true });
const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CodeConnectionDetails as MobileDetails, CodeConnectionHeadline } from '../mobile/components/native/CodeConnectionDetails';
import { codeConnectionSummary, codeRelayNote } from '../mobile/components/native/roomDiag';
import { CodeReadRoutes } from '../../packages/shared/src/codeReadRoutes';
import './renderer/styles.css';

const scope = {accountId:'fixture-account',deviceId:'fixture-viewer',computerId:'fixture-computer',protocol:1};
const computer = { id:scope.computerId,name:'Paired Mac',pairedAt:new Date(0).toISOString(),lastSeenAt:new Date().toISOString() };
const runtime = { protocol:1, features:['code'], permissions:['coding'], defaults:{ code:'claude', chat:'claude' },
  providers:{ claude:{ auth:'authenticated', allowance:'available' }, codex:{ auth:'unknown', allowance:'unknown' } } };
const account = { id:scope.accountId, name:'Fixture account', email:'fixture@example.test' };
const device = { id:scope.deviceId, name:'Fixture Desktop', kind:'desktop' };
const observers = new Set();
let current = { auth:'signed-in', account, device, connected:true, workReady:true, presence:{ type:'presence', daemonConnected:true, computer, runtime, readOnly:false } };
let healthState;
const hour = 60 * 60 * 1000;
window.lucidityCode = { platform:'darwin', subscribe: fn => { observers.add(fn); return () => observers.delete(fn); },
  request: async (method, args) => {
    if (method === 'connection') return current;
    if (method === 'connectionHealth') {
      if (args.accountId !== scope.accountId || args.computerId !== scope.computerId) throw Error('Wrong health scope');
      if (!['health-healthy','health-unstable'].includes(healthState)) return null;
      const now = Date.now();
      return { computerId:scope.computerId, sampledAt:now,
        unstableUntil:healthState === 'health-unstable' ? now + hour : undefined,
        ...(args.history ? {history:{observedFrom:now - 12 * 24 * hour, outages:[
          {start:now - 28 * hour, end:now - 27.4 * hour, cause:'sleep', drop:false},
          {start:now - 2.2 * hour, end:now - 2 * hour, cause:'unknown', drop:true},
          {start:now - .7 * hour, end:now - .45 * hour, cause:'unknown', drop:true},
        ]}} : {}) };
    }
    throw Error(method);
  } };
window.reportError = error => { throw error; };
const { ConnectionBar } = await import('./renderer/ConnectionBar');
const routes = new CodeReadRoutes();
let input;
async function setState(state) {
  healthState = state;
  const online = ['relay','offline-presence','awaiting-presence','unknown-provider','observer','recovered',
    'health-healthy','health-unstable','health-no-data'].includes(state);
  const signedIn = state !== 'changed';
  const daemonConnected = (online && state !== 'offline-presence') || state === 'lan-relay-drop';
  const reported = state.startsWith('health-') ? {...runtime, providers:{...runtime.providers,
    codex:{auth:'authenticated', allowance:'available', accountScoped:true}}} : runtime;
  const live = { type:'presence', daemonConnected, computer, runtime:daemonConnected ? reported : null, readOnly:state === 'observer' };
  const presence = signedIn ? live : null;
  routes.bind();
  routes.bind(scope);
  // Model previously verified evidence, then apply the observed mobile lifecycle:
  // a socket drop leaves the scope intact; explicit offline presence has no protocol.
  if (['local','lan-relay-drop','offline-presence','revoked','stale'].includes(state)) await routes.probe(state === 'local' ? 'same-host' : 'lan', async () =>
    state === 'revoked' ? {state:'denied',reason:'Revoked'} : {state:'ready',value:{
      scope, expiresAt:Date.now() + 60_000, read:async () => ({state:'unavailable'}),
    }});
  if (state === 'offline-presence') routes.bind();
  const direct = routes.directEvidence(scope).map(item => state === 'stale' ? {...item, verifiedUntil: 1} : item);
  current = { ...current, connected:online, workReady:online && daemonConnected, account:signedIn ? account : undefined, presence, directReadEvidence:direct };
  observers.forEach(fn => fn({type:'connection',connection:current}));
  input = { identity:signedIn ? 'current' : 'unknown', relay:!signedIn ? 'unknown' : online ? 'connected'
      : ['reconnecting','lan-relay-drop'].includes(state) ? 'reconnecting' : 'disconnected',
    presence, presenceFresh:online && state !== 'awaiting-presence', direct, provider:state === 'unknown-provider' ? 'codex' : 'claude' };
}
await setState('relay');

function Fixture() {
  const [client, setClient] = useState('desktop');
  const [scheme, setScheme] = useState('dark');
  const [state, set] = useState('relay');
  const [opened, open] = useState(false);
  window.show = async (next, platform = client, theme = scheme) => {
    await setState(next);
    set(next); setClient(platform); setScheme(theme);
  };
  const mobile = client !== 'desktop';
  const snap = { status:input.relay === 'reconnecting' ? 'connecting' : current.connected ? 'open' : 'closed',
    daemonConnected:current.connected && current.presence?.daemonConnected, pongsSeen:1 };
  const code = codeConnectionSummary(input, snap);
  const relayNote = codeRelayNote(input, snap, false, false);
  const colors = scheme === 'dark' ? { color:'#ededed', background:'#151515' } : { color:'#202020', background:'#f8f8f8' };
  return <main data-fixture-state={state} style={{...colors, minHeight:'100vh', padding:16}}>
    <header style={{display:'flex', justifyContent:'space-between', alignItems:'center', minHeight:44, gap:12}}>
      {mobile ? <button aria-label="Connection diagnostics" onClick={() => open(!opened)}
        style={{width:44,height:44,borderRadius:22,border:'1px solid #8886',color:'inherit',background:'transparent'}}>●</button> : null}
      <strong>Lucidity Code</strong>
      {!mobile && <ConnectionBar key={state === 'health-unreachable' ? 'health-unstable' : state.startsWith('health-') ? state : 'existing'} compact reconnecting={state === 'reconnecting'}
        onSettings={() => {}}
        codeContext={{ accountId:scope.accountId,computerId:scope.computerId,reconnecting:state === 'reconnecting',
          workspace:{provider:state === 'unknown-provider' || state.startsWith('health-') ? 'codex' : 'claude',canSend:current.workReady,
            ...(state === 'local' ? {canQueue:true,directSend:'same-host'} : {})} }} />}
    </header>
    <p style={{ marginTop:30 }}>Main · Release notes</p>
    <textarea aria-label="Draft" defaultValue="Check the changelog before publishing." style={{width:'min(100%,460px)',padding:10,marginTop:14}} />
    {mobile && opened && <section aria-label="Code connection status" role="dialog"
      style={{ ...colors, position:'absolute',left:0,right:0,bottom:0, padding:'18px 16px 26px',border:'1px solid #8885',borderRadius:'18px 18px 0 0' }}>
      <header style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <strong>Connection</strong><button onClick={() => open(false)} style={{minHeight:44}}>Done</button>
      </header>
      <CodeConnectionHeadline verdict={code.verdict} scheme={scheme} />
      <MobileDetails rows={code.rows} scheme={scheme} />
      {relayNote && <span>{relayNote}</span>}
    </section>}
  </main>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;

let chrome, socket;
try {
  const { outputFiles } = await build({
    stdin: { contents: fixture, resolveDir: desktop, loader: 'tsx' }, bundle: true, jsx: 'automatic',
    format: 'esm', target: 'chrome120', outfile: join(profile, 'fixture.js'), write: false,
    tsconfigRaw: { compilerOptions: { baseUrl: resolve(desktop, '../..'),
      paths: {
        '@/*': ['apps/mobile/*'],
        '@lucidity/shared': ['packages/shared/src/index.ts'],
        '@lucidity/shared/paired-lan-reads': ['packages/shared/src/pairedLanReads.ts'],
      } } },
    alias: { 'react-native': resolve(desktop, '../mobile/node_modules/react-native-web'),
      react: join(desktop, 'node_modules/react'), 'react-dom': join(desktop, 'node_modules/react-dom') },
    plugins: [{ name: 'navigation-theme', setup(bundle) {
      bundle.onResolve({ filter: /^expo-router\/react-navigation$/ }, () => ({ path: 'theme', namespace: 'fixture' }));
      bundle.onLoad({ filter: /^theme$/, namespace: 'fixture' }, () => ({
        contents: 'export const DarkTheme = {}, DefaultTheme = {};',
      }));
    } }],
    loader: { '.woff2': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' },
  });
  const js = outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = outputFiles.find(file => file.path.endsWith('.css')).text;
  chrome = spawn(process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--disable-background-networking', '--disable-gpu', '--use-mock-keychain',
    '--no-first-run', '--no-default-browser-check', '--disk-cache-size=1024',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const until = async check => {
    for (let i = 0; i < 120; i++) { const value = await check(); if (value) return value; await delay(50); }
    throw Error('Connection fixture timed out');
  };
  const port = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null));
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const call = (method, params = {}) => new Promise((done, fail) => {
    const id = ++sequence;
    const receive = ({ data }) => {
      const response = JSON.parse(data);
      if (response.id !== id) return;
      socket.removeEventListener('message', receive);
      if (response.error) fail(Error(response.error.message));
      else done(response.result);
    };
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  // The page is synthetic. An inline blob module avoids starting another local server.
  await evaluate(`document.head.innerHTML = '<meta name="viewport" content="width=device-width,initial-scale=1">';
    document.body.innerHTML = '<div id="root"></div>';
    const style = document.createElement('style'); document.head.append(style); style.textContent = ${JSON.stringify(css)};
    import(URL.createObjectURL(new Blob([${JSON.stringify(js)}], {type:'text/javascript'}))).then(() => true)`);
  await until(() => evaluate('typeof window.show === "function"'));
  const setViewport = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); void 0`);
  const show = (state, client, theme) => evaluate(`window.show(${[state, client, theme].map(JSON.stringify).join(',')});`);
  const includes = label => until(() => evaluate(`document.querySelector('[role=dialog]')?.textContent.includes(${JSON.stringify(label)})`));
  const capture = async name => {
    await evaluate('document.fonts.ready.then(() => true)');
    const { data } = await call('Page.captureScreenshot');
    await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'));
  };
  const fits = () => evaluate(`(() => { const r=document.querySelector('[role=dialog]').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`);
  await setViewport(360, 520);
  await click('[aria-label="Computer connection"]');
  await includes('Connected through relay');
  await capture('desktop-relay-dark');
  await show('local', 'desktop', 'dark'); await includes('Verified on this computer');
  await includes('Can try sending on this Mac');
  assert.equal(await fits(), true);
  await capture('desktop-local-dark-narrow');
  for (let i = 0; i < 20; i++) {
    await show('reconnecting', 'desktop', 'dark'); await includes('Relay reconnecting');
    await show('recovered', 'desktop', 'dark'); await includes('Connected through relay');
  }
  await show('observer', 'desktop', 'dark'); await includes('Another device has control');
  assert.equal(await evaluate('Array.from(document.querySelectorAll("button")).some(b=>b.textContent==="Use here")'), true);
  await evaluate('document.querySelector(\'[aria-label="Computer connection"]\').focus(); void 0');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await until(() => evaluate('!document.querySelector("[role=dialog]")'));
  assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Computer connection');

  await setViewport(960, 844);
  for (const [state, label, className] of [
    ['health-no-data', 'Not yet observed', 'unknown'],
    ['health-healthy', 'Stable', 'healthy'],
    ['health-unstable', 'Unstable', 'unstable'],
  ]) {
    await show(state, 'desktop', 'dark');
    await until(() => evaluate(`!!document.querySelector('[data-fixture-state="${state}"] .computer-badge-icon .connection-health-${className}')`));
    if (state === 'health-unstable')
      assert.equal(await evaluate('document.querySelector(".connection-health-warning")?.textContent.includes("may take longer")'), true);
    await click('[aria-label="Computer connection"]');
    await includes(label);
    assert.equal(await evaluate('document.querySelectorAll("[role=gridcell]").length'), 360);
    assert.equal(await fits(), true);
    if (state === 'health-no-data')
      await until(() => evaluate('document.querySelectorAll(".connection-history-chart .missing").length === 360'));
    if (state === 'health-unstable') {
      await until(() => evaluate('!!document.querySelector(\'.connection-history-chart [aria-label*="Unknown cause"]\')'));
      const point = await evaluate(`(() => {const r=document.querySelector('.connection-history-chart [aria-label*="Unknown cause"]').getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await until(() => evaluate('document.querySelector("[role=tooltip]")?.textContent.includes("Unknown cause")'));
      await capture('desktop-health-tooltip-hover');
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await evaluate('document.querySelector(\'.connection-history-chart [aria-label*="Unknown cause"]\').focus(); void 0');
      await until(() => evaluate('document.querySelector("[role=tooltip]")?.textContent.includes("Longest drop")'));
      await capture('desktop-health-tooltip-focus');
      const before = await evaluate('document.activeElement.dataset.hour');
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft' });
      assert.equal(Number(await evaluate('document.activeElement.dataset.hour')), Number(before) - 1);
    }
    await capture(`desktop-${state}`);
  }
  await show('health-unreachable', 'desktop', 'dark');
  await until(() => evaluate('!!document.querySelector(".computer-badge-icon .connection-health-unreachable")'));
  await includes('Unreachable');
  await capture('desktop-health-unreachable');

  await setViewport(320, 568);
  await show('lan-relay-drop', 'ios', 'light');
  await until(() => evaluate('!!document.querySelector(\'[aria-label="Connection diagnostics"]\')'));
  await click('[aria-label="Connection diagnostics"]');
  await includes('Verified on local network');
  await includes('Relay reconnecting');
  await includes('Send access unconfirmed');
  assert.equal(await evaluate('!!document.querySelector(\'[aria-label="Verified on local network"]\')'), true);
  assert.equal(await fits(), true);
  await capture('mobile-lan-relay-drop-light-narrow');
  await show('offline-presence', 'android', 'dark');
  await includes('Unavailable through relay');
  await includes('Computer absent from the relay room');
  await includes('Send access unconfirmed');
  assert.equal(await evaluate('!!document.querySelector(\'[aria-label="Unavailable through relay"]\')'), true);
  assert.equal(await evaluate('document.querySelector("[role=dialog]").textContent.includes("Verified on local network")'), false);
  assert.equal(await fits(), true);
  await capture('mobile-offline-presence-dark-narrow');
  for (const [state, label] of [['stale','Last local check is stale'], ['revoked','Local access could not be verified'],
    ['unknown-provider','Readiness unknown'], ['disconnected','Reachability unknown'], ['changed','Sync unverified'],
    ['awaiting-presence','Waiting for current relay presence'],
    ['recovered','Connected through relay']]) {
    await show(state, 'android', 'dark'); await includes(label);
    assert.equal(await fits(), true);
  }
  await show('unknown-provider', 'android', 'dark'); await includes('Readiness unknown');
  await capture('mobile-provider-dark-narrow');
  assert.equal(await evaluate('document.querySelector("textarea").value'), 'Check the changelog before publishing.');
  console.log('Connection fixture passed. Desktop health and tooltips at 960px, 20 reconnects at 360px, and existing mobile checks at 320px.');
} finally {
  socket?.close();
  if (chrome && chrome.exitCode === null) { const exited = once(chrome, 'exit'); chrome.kill(); await exited; }
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
