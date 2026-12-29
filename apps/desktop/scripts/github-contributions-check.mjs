/** Render the production Contributions popover against isolated Desktop bridge fixtures. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const desktop = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(desktop, '../../.context/desktop-contributions');
const work = await mkdtemp(path.join(tmpdir(), 'lucidity-contributions-'));
const chrome = process.argv[2] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, Monitor } from 'lucide-react';
import './renderer/styles.css';
window.fixture = { accountId: 'account-a', connected: true, browser: [], starts: 0, refreshes: 0 };
let listener;
const days = Array.from({length: 150}, (_, index) => {
  const sample = Math.imul(index + 1, 1103515245) >>> 16;
  const contributionCount = [0, 1, 2, 6, 13, 25][(sample ^ (sample >>> 5)) % 6];
  const contributionLevel = ['NONE','FIRST_QUARTILE','SECOND_QUARTILE','THIRD_QUARTILE','FOURTH_QUARTILE','FOURTH_QUARTILE'][
    [0, 1, 2, 6, 13, 25].indexOf(contributionCount)
  ];
  return {date: new Date(Date.UTC(2026, 7, 2 + index)).toISOString().slice(0,10), contributionCount, contributionLevel};
});
days.at(-1).contributionCount = 25;
days.at(-1).contributionLevel = 'FOURTH_QUARTILE';
const weeks = Array.from({length: Math.ceil(days.length / 7)}, (_, index) => ({contributionDays: days.slice(index * 7, index * 7 + 7)}));
const snapshot = {login: 'sample-developer', fetchedAt: Date.now(), totalContributions: 11059, weeks};
window.lucidityCode = {
  platform: 'darwin',
  subscribe(callback) { listener = callback; return () => { listener = undefined; }; },
  async request(method, input) {
    const f = window.fixture;
    if (method.startsWith('github') && input.accountId !== f.accountId) throw Error('Wrong account');
    if (method === 'githubConnection') return {available: true, connection: f.connected ? {id: f.accountId, login: snapshot.login, source:'github'} : null};
    if (method === 'githubContributions') {
      if (input.refresh) f.refreshes++;
      if (f.fail) throw Error('Temporarily unavailable.');
      return {status: 'ready', snapshot, retryAt: Date.now() + 60000};
    }
    if (method === 'githubConnect') f.starts++;
    if (method === 'openExternal') f.browser.push(input.url);
  }
};
window.completeSignIn = () => {
  window.fixture.connected = true;
  listener({type:'githubConnectionChanged', accountId:window.fixture.accountId});
};
const { GitHubContributions } = await import('./renderer/GitHubContributions');
function Fixture() {
  const [accountId, setAccountId] = useState(window.fixture.accountId);
  window.switchAccount = (id, connected) => {
    Object.assign(window.fixture, {accountId: id, connected});
    setAccountId(id);
  };
  return <div className="workbench" data-account={accountId}>
    <header className="titlebar">
      <div className="titlebar-sidebar">Code</div>
      <div className="window-actions">
        <button className="icon-button toolbar-icon-button" aria-label="Devices"><Bell size={16} /></button>
        <GitHubContributions key={accountId} accountId={accountId} />
        <button className="icon-button toolbar-icon-button" aria-label="Computer"><Monitor size={16} /></button>
      </div>
    </header>
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;

await mkdir(output, { recursive: true });
let server, child, socket;
try {
  await build({
    stdin: { contents: fixture, loader: 'tsx', resolveDir: desktop },
    bundle: true, jsx: 'automatic', format: 'esm', outfile: path.join(work, 'fixture.js'),
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  });
  server = createServer(async (request, response) => {
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>');
      return;
    }
    const file = path.basename(request.url ?? '');
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream');
    try { response.end(await readFile(path.join(work, file))); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = path.join(work, 'profile');
  child = spawn(chrome, ['--headless=new', '--disable-background-networking', '--no-first-run', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  child.on('error', error => console.error(error));
  const until = async check => {
    for (let i = 0; i < 160; i++) {
      const value = await check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Timed out waiting for rendered Contributions state');
  };
  const port = await until(async () => (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]);
  const [page] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const packet = JSON.parse(data), handler = pending.get(packet.id);
    if (!handler) return;
    pending.delete(packet.id);
    if (packet.error) handler.reject(Error(packet.error.message));
    else handler.resolve(packet.result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const reply = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const open = '[aria-label="Contributions"]', panel = '.github-contributions-popover', selected = '[aria-selected="true"] button';
  const click = async selector => {
    const { x, y } = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({block:'nearest'}); const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x, y, clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x, y, clickCount: 1 });
  };
  const key = async key => {
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key });
  };
  const viewport = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const capture = async name => {
    await evaluate('document.fonts.ready.then(() => true)');
    const clip = await evaluate(`(() => { const r = document.querySelector('${panel}').getBoundingClientRect();
      const x = Math.max(0, r.x - 8); return { x, y: 0, width: Math.min(innerWidth - x, r.width + 16),
        height: Math.ceil(r.bottom + 8), scale: 1 }; })()`);
    const { data } = await call('Page.captureScreenshot', { clip });
    await writeFile(path.join(output, name + '.png'), Buffer.from(data, 'base64'));
  };
  await viewport(1100, 710);
  await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(() => exists(open));
  await click(open);
  await until(() => exists(selected));
  assert.equal(await evaluate('document.querySelectorAll("[role=row]").length'), 7);
  assert.match(await evaluate(`document.querySelector('${panel}').innerText`), /11,059[\s\S]*25 contributions on 29 Dec/);
  assert.equal(await exists('.github-pin-link'), false);
  await capture('connected');
  await click('[aria-label="Previous quarter"]');
  assert.match(await evaluate('document.querySelector(".github-contributions-period").innerText'), /Jul – Sep 2026/);
  await click('[aria-label="Next quarter"]');
  await evaluate(`document.querySelector('${selected}').focus()`);
  await key('ArrowLeft');
  assert.match(await evaluate('document.activeElement.ariaLabel'), /22 Dec/);
  await click('.github-contributions-grid [role=gridcell] button');
  assert.notEqual(await evaluate('document.querySelector(".github-contributions-day").innerText'), '25 contributions on 29 Dec');

  for (const [index, filter] of ['review-requested', 'author', 'assignee'].entries()) {
    await click(`.github-contributions-shortcuts button:nth-child(${index + 1})`);
    const url = new URL(await evaluate('window.fixture.browser.at(-1)'));
    assert.equal(url.origin, 'https://github.com');
    assert.match(url.searchParams.get('q'), new RegExp(filter + ':sample-developer'));
  }

  await click('.github-contributions-pins > button');
  await call('Input.insertText', { text: 'example/example-repo' });
  await click('.github-contributions-pins [type=submit]');
  await click('.github-pin-link');
  assert.equal(await evaluate('window.fixture.browser.at(-1)'), 'https://github.com/example/example-repo');
  await capture('pinned');

  await evaluate('window.fixture.fail = true');
  await click('[aria-label="Refresh contributions"]');
  await until(() => evaluate('document.querySelector(".github-contributions-refresh").innerText.includes("Temporarily unavailable")'));
  assert.equal(await exists(selected), true, 'a refresh error retains the current account’s graph');
  await evaluate('window.fixture.fail = false');
  await key('Escape');
  assert.equal(await exists(panel), false);
  assert.equal(await evaluate('document.activeElement.ariaLabel'), 'Contributions');
  await click(open);
  await until(() => exists('.github-pin-link'));
  await evaluate('window.switchAccount("account-b", false)');
  await until(() => evaluate('!document.querySelector(".github-contributions-popover")'));
  await click(open);
  await until(() => exists('.github-contributions-sign-in'));
  assert.equal(await exists('[role=grid], .github-contributions-shortcuts, .github-contributions-pins'), false);
  assert.deepEqual(await evaluate(`(() => {const r = document.querySelector('${panel}').getBoundingClientRect(); return [r.width,r.height]})()`), [400, 400]);
  await capture('signed-out');
  await viewport(370, 680);
  assert.equal(await evaluate(`(() => {const r = document.querySelector('${panel}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth})()`), true);
  await click('.github-contributions-connect');
  assert.equal(await evaluate('window.fixture.starts'), 1);
  await evaluate('window.completeSignIn()');
  await until(() => exists(selected));
  assert.equal(await exists('.github-pin-link'), false);
  await click('[aria-label="Close contributions"]');
  assert.equal(await exists(panel), false);
  await evaluate('window.switchAccount("account-a", true)');
  await until(() => exists('.workbench[data-account="account-a"]'));
  await click(open);
  await until(() => exists('.github-pin-link'));
  await click('[aria-label="Remove example/example-repo"]');
  assert.equal(await exists('.github-pin-link'), false);
  console.log(`Contributions browser checks passed. Screenshots in ${output}`);
} finally {
  socket?.close();
  if (child?.pid && child.exitCode === null) {
    const exit = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exit;
  }
  server?.close();
  await rm(work, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
