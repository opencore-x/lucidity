/** Exercise the real Devices settings UI against isolated account fixtures. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/account-devices/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';

import './renderer/styles.css'; import './renderer/settings.css';
const now = new Date().toISOString();
let devices = ['Mac mini', 'iPhone', 'iPad'].map((name, index) => ({ id: String(index), name, kind: ['desktop','phone','tablet'][index], role: index ? 'access' : 'computer', current: index === 1, connected: index === 1, inControl: index === 1, appVersion: '0.18.0', createdAt: now, lastSeenAt: now }));
let newDevices = ['2']; window.deviceWrites = []; window.failDevices = false;
window.deviceReads = 0; window.holdDeviceReads = true; window.pendingDeviceReads = [];
window.setDeviceFixture = (rows, fresh = []) => { devices = rows; newDevices = fresh; };
window.reviewLinks = 0; window.deviceAccountId = 'fixture-account';
const connection = () => ({ auth: 'signed-in', account: { id: window.deviceAccountId }, newDevices: devices.filter(d => newDevices.includes(d.id)) });
window.publishDevices = () => window.deviceEvent({type:'connection', connection:connection()});
window.releaseDeviceReads = () => { window.holdDeviceReads = false; window.pendingDeviceReads.splice(0).forEach(resolve => resolve()); };
window.lucidityCode = { platform: 'darwin', subscribe(listener) { window.deviceEvent = listener; return () => { window.deviceEvent = undefined; }; }, async request(method, input) {
  if (method === 'connection') return connection();
  if (method === 'listDevices') {
    window.deviceReads++;
    const result = { devices: [...devices], newDevices: [...newDevices] }, fail = window.failDevices;
    if (window.holdDeviceReads) await new Promise(resolve => window.pendingDeviceReads.push(resolve));
    if (fail) throw Error('Offline. Try again.');
    return result;
  }
  if (window.failDevices) throw Error('Offline. Try again.');
  window.deviceWrites.push({ method, input });
  if (method === 'renameAccountDevice') devices = devices.map(d => d.id === input.id ? {...d, name: input.name} : d);
  if (method === 'removeAccountDevice') devices = devices.filter(d => d.id !== input.id);
  if (method === 'reviewDevices') {
    if (window.addSignInOnReview) {
      window.addSignInOnReview = false;
      devices = [...devices, {...devices[0], id: 'new-phone', name: 'New iPhone', kind: 'phone', createdAt: new Date(Date.parse(input.through) + 1000).toISOString()}];
      newDevices = [...newDevices, 'new-phone'];
    }
    newDevices = newDevices.filter(id => devices.some(d => d.id === id && d.createdAt > input.through));
    window.publishDevices();
  }
}};
const { SettingsPage } = await import('./renderer/SettingsPage');
const { DeviceNotifications } = await import('./renderer/DeviceNotifications');
const { IconButton } = await import('./renderer/ui');
function Fixture() {
  const [showSettings, setShowSettings] = React.useState(true);
  window.closeFixtureSettings = () => setShowSettings(false);
  return <>
  <div className="window-actions" style={{ justifyContent: 'flex-end' }}>
    <IconButton label="Toolbar reference" onClick={() => {}}>↻</IconButton>
    <DeviceNotifications accountId="fixture-account" onReview={() => { window.reviewLinks++; setShowSettings(true); }} />
  </div>
  {showSettings && <SettingsPage initialPage="devices" onClose={() => setShowSettings(false)} />}
  </>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;
// The unrelated hidden Appearance pane loads Monaco workers through Vite.
// Keep this fixture on the production Settings shell and Devices pane only.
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
  const refresh = '[aria-label="Refresh devices"]';
  const screenshot = async name => {
    await evaluate('document.fonts.ready');
    await writeFile(path.join(output, name + '.png'), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  };
  const key = async key => {
    await call('Input.dispatchKeyEvent', {type: 'keyDown', key, code: key, text: key === 'Enter' ? '\r' : undefined, windowsVirtualKeyCode: key === 'Tab' ? 9 : key === 'Enter' ? 13 : 27});
    await call('Input.dispatchKeyEvent', {type: 'keyUp', key, code: key});
  };
  const bell = '.device-notifications .popover-trigger';
  const inbox = '.device-notifications [role=dialog]';
  await until(() => evaluate(`document.querySelector('${bell}')?.getAttribute('aria-label').includes('1 new device sign-in')`));
  assert.equal(await evaluate(`Boolean(document.querySelector('${inbox}'))`), false);
  await until(() => evaluate(`!!document.querySelector('${refresh}')?.disabled`));
  assert.equal(await evaluate(`document.querySelectorAll('.devices-settings section').length`), 0);
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /Loading devices/);
  await screenshot('devices-initial-loading');
  await evaluate('window.releaseDeviceReads()');
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length === 3`));
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /iPad/);
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /This device · In control · Connected/);
  assert.equal(await evaluate(`document.querySelectorAll('#settings-heading').length`), 1);
  const geometry = await evaluate(`(() => {
    const button = document.querySelector('${refresh}').getBoundingClientRect();
    const title = document.querySelector('#settings-heading').getBoundingClientRect();
    const style = getComputedStyle(document.querySelector('${refresh}'));
    const reference = getComputedStyle(document.querySelector('[aria-label="Toolbar reference"]'));
    const properties = ['width', 'height', 'border', 'borderRadius', 'color', 'backgroundColor'];
    return { centered: Math.abs(button.y + button.height / 2 - title.y - title.height / 2) < 1,
      trailing: button.x > title.right, stylesMatch: properties.every(key => style[key] === reference[key]) };
  })()`);
  assert.deepEqual(geometry, {centered: true, trailing: true, stylesMatch: true});
  await screenshot('devices-desktop');
  await evaluate(`document.querySelector('#settings-heading').focus()`);
  await key('Tab');
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Refresh devices');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'solid');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineOffset`), '-2px');
  await screenshot('devices-keyboard-focus');
  await evaluate('window.holdDeviceReads = true');
  const readsBefore = await evaluate('window.deviceReads');
  await key('Enter');
  await until(() => evaluate(`document.querySelector('${refresh}').disabled`));
  await click(refresh);
  assert.equal(await evaluate('window.deviceReads'), readsBefore + 1);
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-list li').length`), 3);
  assert.match(await evaluate(`document.querySelector('.devices-refresh-status').textContent`), /Refreshing devices/);
  await screenshot('devices-refreshing');
  await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${refresh} svg')).animationName`), 'none');
  await evaluate('window.releaseDeviceReads()');
  await until(() => evaluate(`!document.querySelector('${refresh}').disabled`));
  await evaluate('window.failDevices = true');
  await click(refresh);
  await until(() => evaluate(`document.querySelector('.devices-settings > [role="alert"]')?.textContent.includes('Offline')`));
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-list li').length`), 3);
  assert.equal(await evaluate(`document.querySelector('${refresh}').disabled`), false);
  await screenshot('devices-refresh-failure');
  await evaluate('window.failDevices = false');
  await click(refresh);
  await until(() => evaluate(`!document.querySelector('.devices-settings > [role="alert"]')`));
  await click('[aria-label="Rename iPad"]');
  await until(() => evaluate(`Boolean(document.querySelector('.modal input'))`));
  await evaluate(`(() => {const e=document.querySelector('.modal input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Travel iPad');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await evaluate(`window.failDevices=true;document.querySelector('.modal form').requestSubmit()`);
  await until(() => evaluate(`document.querySelector('.modal [role="alert"]')?.textContent.includes('Offline')`));
  assert.equal(await evaluate(`document.querySelector('.modal input').value`), 'Travel iPad');
  await evaluate(`window.failDevices=false;document.querySelector('.modal form').requestSubmit()`);
  await until(() => evaluate(`!!document.querySelector('[aria-label="Remove Travel iPad"]')`));
  await click('[aria-label="Remove Travel iPad"]');
  await until(() => evaluate(`document.querySelector('.modal')?.textContent.includes('Saved conversations and notes are kept')`));
  assert.equal(await evaluate(`window.deviceWrites.filter(w=>w.method==='removeAccountDevice').length`), 0);
  await evaluate(`[...document.querySelectorAll('.modal button')].find(b=>b.textContent==='Cancel').click()`);
  await until(() => evaluate(`!document.querySelector('.modal')`));
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-list li').length`), 3);
  await click('[aria-label="Remove Travel iPad"]');
  await until(() => evaluate(`!!document.querySelector('.modal .danger-button')`));
  await click('.modal .danger-button');
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length===2`));
  await click('.device-alert button');
  await until(() => evaluate(`!document.querySelector('.device-alert')`));
  assert.equal(await evaluate(`window.deviceWrites.filter(w => w.method === 'reviewDevices').length`), 1);
  await evaluate(`window.setDeviceFixture([{id:'long',name:'Studio computer with a very long name for testing narrow windows',kind:'desktop',role:'computer',connected:false,sharedCredential:true,createdAt:new Date().toISOString(),lastSeenAt:new Date().toISOString()}], ['long'])`);
  await click(refresh);
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length === 1`));
  for (const [width, height, scale, name] of [[1180,820,1,'wide'], [760,780,1,'narrow'], [585,600,1.3,'narrow-130']]) {
    await call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: scale, mobile: false});
    const bounds = await evaluate(`(() => {
      const scroll = document.querySelector('.settings-scroll');
      const button = document.querySelector('${refresh}').getBoundingClientRect();
      const actions = document.querySelector('.account-device-actions').getBoundingClientRect();
      const copy = document.querySelector('.account-device-copy').getBoundingClientRect();
      return {overflow: scroll.scrollWidth > scroll.clientWidth, headerVisible: button.right <= innerWidth,
        actionsBelow: actions.top >= copy.bottom, leftAligned: Math.abs(actions.left-copy.left) < 1};
    })()`);
    assert.equal(bounds.overflow, false);
    assert.equal(bounds.headerVisible, true);
    if (width < 800) { assert.equal(bounds.actionsBelow, true); assert.equal(bounds.leftAligned, true); }
    await screenshot('devices-' + name);
    if (scale > 1) {
      await evaluate(`document.querySelector('.account-device-actions').scrollIntoView({block:'center'})`);
      const actionVisible = await evaluate(`(() => { const b = document.querySelector('.account-device-actions').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; })()`);
      assert.equal(actionVisible, true);
      await screenshot('devices-' + name + '-scrolled');
    }
  }
  await click('[aria-label^="Remove Studio"]');
  await until(() => evaluate(`document.querySelector('.modal')?.textContent.includes('other integrations using that key')`));
  await key('Escape');
  await until(() => evaluate(`!document.querySelector('.modal')`));
  assert.match(await evaluate(`document.activeElement.getAttribute('aria-label')`), /^Remove Studio/);
  await evaluate('window.setDeviceFixture([])');
  await click(refresh);
  await until(() => evaluate(`document.querySelectorAll('.devices-empty').length === 2`));
  await screenshot('devices-empty');
  await call('Emulation.setDeviceMetricsOverride', {width:960, height:780, deviceScaleFactor:1, mobile:false});
  await evaluate(`(() => {
    const date = '2026-12-16T12:10:00.000Z';
    const device = { connected: false, appVersion: '0.18.0', createdAt: date, lastSeenAt: date, signedInAt: date };
    window.setDeviceFixture([
      {...device,id:'host-mini',installationId:'mini',name:'Mac mini',kind:'desktop',role:'computer',connected:true},
      {...device,id:'app-mini',installationId:'mini-app',name:'Mac mini app',kind:'desktop',role:'access',computerGroupId:'host-mini',current:true,inControl:true,connected:true},
      {...device,id:'host-pro',installationId:'pro',name:'MacBook Pro',kind:'desktop',role:'computer'},
      {...device,id:'phone',installationId:'phone',name:'iPhone 14',kind:'phone',role:'access',installationGroupId:'phone'},
      {...device,id:'phone-recent',installationId:'phone',name:'iPhone 14',kind:'phone',role:'access',installationGroupId:'phone',connected:true},
    ]);
  })()`);
  await click(refresh);
  await until(() => evaluate(`document.querySelectorAll('.devices-settings section > ul > li').length === 3`));
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-group summary').length`), 2);
  assert.match(await evaluate(`document.querySelector('.account-device-group summary').textContent`), /Mac mini.*This device.*In control/);
  await screenshot('devices-installations');
  await click('.account-device-group summary');
  await until(() => evaluate(`document.querySelector('.account-device-group details[open]')?.innerText.includes('App sign-in')`));
  await screenshot('devices-installations-expanded');
  await click('[aria-label="Remove Mac mini app"]');
  await until(() => evaluate(`document.querySelector('.modal')?.textContent.includes('Other sign-ins keep their access')`));
  await click('.modal .danger-button');
  await until(() => evaluate(`!document.querySelector('[aria-label="Remove Mac mini app"]') && !!document.querySelector('[aria-label="Remove Mac mini"]')`));
  assert.equal(await evaluate(`window.deviceWrites.filter(write => write.method === 'removeAccountDevice').at(-1).input.id`), 'app-mini');
  await evaluate(`window.setDeviceFixture([{id:'late',name:'Old account device',kind:'phone',role:'access',createdAt:new Date().toISOString(),lastSeenAt:new Date().toISOString()}]); window.holdDeviceReads = true`);
  await click(refresh);
  await until(() => evaluate(`window.pendingDeviceReads.length === 1`));
  await evaluate(`window.deviceEvent({type:'connection',connection:{auth:'signed-out'}})`);
  await until(() => evaluate(`document.querySelector('.devices-settings > [role=alert]')?.textContent.includes('Sign in to manage')`));
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /Sign in to manage/);
  await evaluate('window.releaseDeviceReads()');
  await evaluate('new Promise(resolve => setTimeout(resolve, 100))');
  assert.equal(await evaluate(`document.querySelectorAll('.account-device-list li').length`), 0);
  assert.match(await evaluate(`document.querySelector('.devices-settings').textContent`), /Sign in to manage/);
  await evaluate(`window.failDevices = true; [...document.querySelectorAll('.settings-sidebar nav button')].find(button => button.textContent === 'Appearance').click()`);
  await until(() => evaluate(`!document.querySelector('.devices-settings')`));
  await evaluate(`[...document.querySelectorAll('.settings-sidebar nav button')].find(button => button.textContent === 'Devices').click()`);
  await until(() => evaluate(`document.querySelector('.devices-settings > [role="alert"]')?.textContent.includes('Offline')`));
  assert.equal(await evaluate(`document.querySelectorAll('.devices-settings section').length`), 0);
  assert.equal(await evaluate(`document.activeElement.id`), 'settings-heading');
  await screenshot('devices-initial-failure');
  await evaluate('window.failDevices = false');
  await click(refresh);
  await until(() => evaluate(`document.querySelectorAll('.account-device-list li').length === 1`));
  console.log('Devices UI: production Settings shell, toolbar styling/focus, initial loading, refresh coalescing/failure/retry, reduced motion, roster/status, rename failure/retry, removal/cancel/security disclosure, review, empty groups, narrow/130% layout and late-read sign-out passed.');
  // The shell normally remounts per account. Reload the fixture after the Settings sign-out case.
  await call('Page.reload', {ignoreCache:true});
  await until(() => evaluate(`document.querySelector('${bell}')?.getAttribute('aria-label').includes('1 new device sign-in')`));
  await evaluate('window.releaseDeviceReads()');
  await evaluate('window.closeFixtureSettings()');
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  await screenshot('device-bell-closed');
  await evaluate(`document.querySelector('${bell}').focus()`);
  await key('Enter');
  await until(() => evaluate(`document.querySelector('${inbox} li strong')?.textContent === 'iPad'`));
  assert.equal(await evaluate(`window.deviceWrites.length`), 0, 'opening Notifications never reviews sign-ins');
  await screenshot('device-bell-pending');
  await key('Tab');
  assert.equal(await evaluate('document.activeElement.textContent'), 'Review devices');
  await key('Escape');
  await until(() => evaluate(`!document.querySelector('${inbox}') && document.activeElement === document.querySelector('${bell}')`));
  await click(bell);
  await click(`${inbox} .quiet-button`);
  assert.equal(await evaluate('window.reviewLinks'), 1);
  await until(() => evaluate(`!!document.querySelector('.devices-settings')`));
  assert.equal(await evaluate('window.deviceWrites.length'), 0, 'Review devices only opens Settings');
  await evaluate('window.closeFixtureSettings()');
  await until(() => evaluate(`!document.querySelector('dialog[open]')`));
  await evaluate('window.failDevices = true');
  await click(bell);
  await until(() => evaluate(`document.querySelector('${inbox} [role=alert]')?.textContent.includes('Offline')`));
  await screenshot('device-bell-error');
  assert.equal(await evaluate(`document.querySelector('${inbox} li strong').textContent`), 'iPad');
  await evaluate('window.failDevices = false');
  await click(`${inbox} .quiet-button:nth-child(2)`);
  await until(() => evaluate(`document.querySelector('${inbox} .primary-button')?.getAttribute('aria-disabled') === 'false'`));
  assert.equal(await evaluate('document.activeElement.textContent'), 'Review devices');
  await evaluate('window.addSignInOnReview = true');
  await click(`${inbox} .primary-button`);
  await until(() => evaluate(`document.querySelector('${inbox} li strong')?.textContent === 'New iPhone'`));
  assert.equal(await evaluate(`window.deviceWrites.filter(w => w.method === 'reviewDevices').length`), 1);
  assert.equal(await evaluate(`window.deviceWrites[0].input.accountId`), 'fixture-account');
  await click(`${inbox} .primary-button`);
  await until(() => evaluate(`document.querySelector('${inbox}')?.textContent.includes('No new device sign-ins')`));
  assert.equal(await evaluate(`document.querySelector('${bell}').getAttribute('aria-label')`), 'Notifications');
  await screenshot('device-bell-empty');
  await evaluate(`window.deviceEvent({type:'connection',connection:{auth:'signed-out'}})`);
  await until(() => evaluate(`!document.querySelector('${inbox}')`));
  console.log('Device notifications: quiet bell, keyboard dismissal, review link, failed refresh and retry, explicit approval and empty state passed.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
