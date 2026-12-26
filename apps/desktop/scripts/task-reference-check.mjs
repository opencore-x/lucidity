/** Render task identifiers in a synthetic Code transcript and Activity sidebar with the production components. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/task-references/browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css';
const prompt = 'Synthetic fixture. Own **LUCI-638** full conversation search beyond loaded pages, for Desktop Code Main and worker chats. Keep [LUCI-629](https://example.com/LUCI-629) as a link, \`LUCI-641\` as code, and UTF-8, SHA-256, GPT-5.5, docs/LUCI-1, LUCI-638.ts, LUCI-638/fix and LUCI-638-fix plain.';
const reply = [
  'PR #965 is open against \`dev\` for LUCI-638. All three checks passed, and LUCI-644 mobile image Send verification is next.',
  '',
  '- LUCI-641 host-read API coverage',
  '- Follow-up for OPEN-11 stays with the parallel worker',
  '',
  '| Task | State |',
  '| --- | --- |',
  '| LUCI-629 | Latest |',
  '',
  'A long sentence that wraps across the conversation column so the identifier near the end of the line, LUCI-1024, moves as a unit rather than splitting at its hyphen.',
].join('\\n');
const overview = {title:'Desktop Code conversation search (LUCI-638)',
  summary:'You asked to extend Desktop Code Find for LUCI-638 and verify mobile image Send on merged dev. Find\\u2019s repeat-match fixes are in PR #965, and the follow-up for LUCI-644 waits on the MacBook validation run that SSH interrupted.',
  topics:[
    {id:'a',title:'LUCI-638 saved conversation search',summary:'Saved search pages through history with bounded reads.',decisions:['Keep LUCI-638 scoped to Desktop Code']},
    {id:'b',title:'LUCI-644 mobile image Send verification',summary:'Waiting on a device.',decisions:[]},
    {id:'c',title:'LUCI-641 host-read API coverage',summary:'Covered by API tests.',decisions:[]},
    {id:'d',title:'LUCI-629 combined connection validation',summary:'You first requested validation of already-pushed PRs, and the three-head overlay passed scoped tests and API-to-daemon enrollment for LUCI-629. UTF-8 output stayed plain, and LUCI-629.ts, LUCI-629/fix and LUCI-629-fix are not references.',decisions:['Retry the MacBook run for LUCI-629']}]};
const state = {status:'ready',plan:null,overview};
const linked = 'See issue #232 and LUCI-638. Upstream other-org/tools#7 is separate.\\n\\n- \`#9 LUCI-9\` stays code\\n- [#10](https://example.test/ten) keeps its target\\n- https://example.test/page#11 and src/app.ts#L12 stay text';
const calls = window.referenceCalls = [];
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method,input){
 if(method==='conversationOverview') return structuredClone(state);
 if(method==='openExternal') { calls.push(['external', input.url]); return; }
 throw Error('Unexpected request: '+method);
}};
const { ActivityPanel } = await import('./renderer/ActivityPanel');
const { MessageMarkdown } = await import('./renderer/MessageMarkdown');
const { WorkbenchNotices } = await import('./src/workbenchNotices');
const notices = new WorkbenchNotices();
const workspace = {id:'fixture',name:'Fixture',messages:[],writable:true,planRevision:0,conversationRevision:'0'};
const noop = () => {};
createRoot(document.getElementById('root')).render(<div style={{display:'flex',height:'100vh',background:'var(--canvas)'}}>
  <main className="messages" style={{flex:1,overflow:'auto',padding:'24px 32px'}}><div className="messages-body" style={{maxWidth:760,margin:'0 auto'}}>
    <article className="message user" data-message-id="u1"><MessageMarkdown text={prompt} humanPrompt workspacePath="/fixture" onOpenFile={noop} onError={noop} /></article>
    <article className="message assistant" data-message-id="a1"><MessageMarkdown text={reply} workspacePath="/fixture" onOpenFile={noop} onError={noop} /></article>
    <article className="message assistant" data-message-id="a2"><MessageMarkdown text={linked} workspacePath="/fixture" repoHtmlUrl="https://github.com/acme/widgets"
      onOpenTask={identifier => calls.push(['task', identifier])} onOpenFile={noop} onError={noop} /></article>
    <article className="message assistant" data-message-id="a3"><MessageMarkdown text="Without metadata #232 and LUCI-638 stay put." workspacePath="/fixture"
      onOpenTask={identifier => calls.push(['task', identifier])} onOpenFile={noop} onError={noop} /></article>
    <article className="message assistant" data-message-id="a4"><MessageMarkdown text="Another host keeps #232 as text." workspacePath="/fixture"
      repoHtmlUrl="https://gitlab.example/acme/widgets" onOpenFile={noop} onError={noop} /></article>
  </div></main>
  <aside style={{width:380,borderLeft:'1px solid var(--line)'}}><ActivityPanel workspace={workspace} notices={notices}/></aside>
</div>);
`;
await build({ stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',outfile:path.join(output,'fixture.js'),platform:'browser',format:'esm',define:{'import.meta.env':'{}'},loader:{'.woff2':'file','.woff':'file','.ttf':'file','.svg':'file'},
  // Code blocks import Monaco's Vite worker entries; the fixture renders no editor, so stub them.
  plugins:[{name:'worker-stub',setup(b){b.onResolve({filter:/\?worker$/},a=>({path:a.path,namespace:'worker-stub'}));b.onLoad({filter:/.*/,namespace:'worker-stub'},()=>({contents:'export default class {}',loader:'js'}));}}] });
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<html data-theme="dark"><head><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'); return; }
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
  const shot = async name => writeFile(path.join(output, name), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  const press = async (key, code, keyCode) => {
    await call('Input.dispatchKeyEvent', {type:'keyDown', key, code, windowsVirtualKeyCode:keyCode, text: key === 'Enter' ? '\r' : undefined});
    await call('Input.dispatchKeyEvent', {type:'keyUp', key, code, windowsVirtualKeyCode:keyCode});
  };

  const errors = [];
  socket.addEventListener('message', ({data}) => { const event = JSON.parse(data); if (event.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(event.params.exceptionDetails).slice(0, 600)); });
  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', {width: 1280, height: 820, deviceScaleFactor: 2, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`!!document.querySelector('.activity-topics') && !!document.querySelector('.message.assistant table')`)).catch(async error => {
    throw Error(`${error.message}: ${await evaluate(`document.body.innerHTML.slice(0, 400)`)}${errors.join('\n')}`);
  });
  await evaluate('document.fonts.ready');

  const texts = await evaluate(`[...document.querySelectorAll('[data-message-id="u1"] .task-reference, [data-message-id="a1"] .task-reference')].map(e => e.textContent)`);
  assert.deepEqual(texts, ['LUCI-638', 'LUCI-638', 'LUCI-644', 'LUCI-641', 'OPEN-11', 'LUCI-629', 'LUCI-1024'], 'transcript marks only standalone identifiers');
  assert.equal(await evaluate(`document.querySelector('.message.user strong > .task-reference')?.textContent`), 'LUCI-638', 'emphasis keeps its element around the reference');
  assert.equal(await evaluate(`[...document.querySelectorAll('.message a, .message code')].some(e => e.querySelector('.task-reference'))`), false, 'links and code stay unstyled');
  assert.equal(await evaluate(`document.querySelector('.message.user a').getAttribute('href')`), 'https://example.com/LUCI-629');
  assert.equal(await evaluate(`document.querySelector('.message.user').textContent.includes('UTF-8, SHA-256, GPT-5.5, docs/LUCI-1, LUCI-638.ts, LUCI-638/fix and LUCI-638-fix plain')`), true, 'non-task text renders unchanged');
  assert.equal(await evaluate(`document.querySelector('.message.assistant td .task-reference')?.textContent`), 'LUCI-629', 'GFM tables still render');
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-message-id="u1"] .task-reference, [data-message-id="a1"] .task-reference')].some(e => e.hasAttribute('role') || e.tabIndex >= 0)`), false,
    'without a task opener chips stay text');

  const a2 = '[data-message-id="a2"]';
  const anchors = await evaluate(`[...document.querySelectorAll('${a2} a')].map(a => [a.textContent, a.getAttribute('href')])`);
  assert.deepEqual(anchors, [['#232', 'https://github.com/acme/widgets/issues/232'], ['other-org/tools#7', 'https://github.com/other-org/tools/issues/7'],
    ['#10', 'https://example.test/ten'], ['https://example.test/page#11', 'https://example.test/page#11']], 'issues link to the trusted repository, explicit links keep their targets');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${a2} .task-reference')].map(e => [e.textContent, e.getAttribute('role'), e.tabIndex])`), [['LUCI-638', 'link', 0]]);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${a2} code')].map(e => e.textContent)`), ['#9 LUCI-9'], 'inline code stays literal');
  assert.equal(await evaluate(`document.querySelector('${a2}').textContent.includes('src/app.ts#L12 stay text')`), true, 'line anchors stay text');
  for (const id of ['a3', 'a4']) assert.equal(await evaluate(`document.querySelectorAll('[data-message-id="${id}"] a').length`), 0, `${id}: no issue link without a trusted GitHub page`);
  assert.equal(await evaluate(`document.querySelector('[data-message-id="a3"] .task-reference')?.getAttribute('role')`), 'link');
  const copied = await evaluate(`(() => { const p = document.querySelector('${a2} p'); const range = document.createRange(); range.selectNodeContents(p);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); const text = selection.toString(); selection.removeAllRanges(); return text; })()`);
  assert.equal(copied, 'See issue #232 and LUCI-638. Upstream other-org/tools#7 is separate.', 'copying keeps the original text');
  await evaluate(`document.querySelector('${a2} .task-reference').click()`);
  await evaluate(`document.querySelector('${a2} a').click()`);
  await evaluate(`document.querySelector('${a2} .task-reference').focus()`);
  await press('Enter', 'Enter', 13);
  await press(' ', 'Space', 32);
  await press('a', 'KeyA', 65);
  await until(() => evaluate(`window.referenceCalls.length >= 4`));
  assert.deepEqual(await evaluate(`window.referenceCalls`), [['task', 'LUCI-638'], ['external', 'https://github.com/acme/widgets/issues/232'], ['task', 'LUCI-638'], ['task', 'LUCI-638']],
    'click, Enter and Space open the task once each and the issue opens externally');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'solid', 'keyboard focus is visible');
  await evaluate(`document.querySelector('${a2}').scrollIntoView({block: 'center'})`);
  await shot('code-references.png');
  await evaluate(`document.querySelector('.messages').scrollTop = 0; document.activeElement.blur()`);

  const activity = await evaluate(`[...document.querySelectorAll('.activity-panel .task-reference')].map(e => e.textContent)`);
  assert.ok(activity.length >= 9 && activity.every(text => /^[A-Z][A-Z0-9]+-\d+$/.test(text)), 'Activity marks identifiers in summary, topics and decisions');
  assert.equal(await evaluate(`[...document.querySelectorAll('.activity-panel .task-reference')].some(e => e.textContent === 'UTF-8')`), false);
  for (const scope of ['.message.user', '.activity-topics details[open] p'])
    assert.equal(await evaluate(`[...document.querySelectorAll(${JSON.stringify(scope + ' .task-reference')})].some(e => /^([.-]\\w|\\/)/.test(e.nextSibling?.textContent ?? ''))`), false, `${scope}: filenames, paths and branches stay plain`);
  assert.equal(await evaluate(`document.querySelector('.activity-topics details[open] p').textContent.includes('LUCI-629.ts, LUCI-629/fix and LUCI-629-fix')`), true);
  assert.equal(await evaluate(`!!document.querySelector('.activity-panel h2 .task-reference')`), false, 'the Activity heading stays plain');
  for (const selector of ['.activity-summary p', '.activity-topics summary', '.activity-topics details[open] p', '.activity-topics li'])
    assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(selector + ' .task-reference')})`), true, selector);

  const style = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('.message.assistant p .task-reference'));
    const key = getComputedStyle(document.querySelector('.message.assistant p .task-reference-key'));
    return {whiteSpace: s.whiteSpace, color: s.color, display: s.display, background: s.backgroundColor, border: s.boxShadow, key: key.color}; })()`);
  assert.deepEqual(style, {whiteSpace: 'nowrap', color: 'rgb(237, 237, 237)', display: 'inline', background: 'rgba(255, 255, 255, 0.06)', border: 'none', key: 'color(srgb 0.929412 0.929412 0.929412 / 0.6)'});
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.task-reference')].every(e => e.firstElementChild?.matches('.task-reference-key') && e.firstElementChild.textContent.endsWith('-') && /^\\d+$/.test(e.lastChild.textContent))`), true, 'every reference draws its key separately from its number');
  const metrics = await evaluate(`(() => { const p = [...document.querySelectorAll('[data-message-id="a1"] p')].at(-1);
    const span = [...p.querySelectorAll('.task-reference')].at(-1);
    return {rects: span.getClientRects().length}; })()`);
  assert.equal(metrics.rects, 1, 'identifier does not split across lines');

  // The chip must not change line height or the two-line Activity clamp.
  const clamp = await evaluate(`(() => { const p = document.querySelector('.activity-summary p'); const line = parseFloat(getComputedStyle(p).lineHeight);
    return {collapsed: p.classList.contains('is-collapsed'), lines: Math.round(p.getBoundingClientRect().height / line)}; })()`);
  assert.deepEqual(clamp, {collapsed: true, lines: 2}, 'summary stays clamped to two lines');

  // Copying a selection yields the original text.
  const selected = await evaluate(`(() => { const p = document.querySelector('.message.assistant p'); const range = document.createRange(); range.selectNodeContents(p);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); const text = selection.toString(); selection.removeAllRanges(); return text; })()`);
  assert.equal(selected, 'PR #965 is open against dev for LUCI-638. All three checks passed, and LUCI-644 mobile image Send verification is next.');

  // The accessible name of a disclosure is its plain title.
  const ax = await call('Accessibility.getFullAXTree');
  const names = ax.nodes.map(node => node.name?.value).filter(Boolean);
  assert.ok(names.includes('LUCI-638 saved conversation search'), 'topic disclosure keeps its plain accessible name');
  await shot('task-references.png');

  await evaluate(`document.querySelector('.activity-read-more').focus()`);
  await press('Enter', 'Enter', 13);
  await until(() => evaluate(`document.querySelector('.activity-read-more').getAttribute('aria-expanded') === 'true'`));
  await evaluate(`document.querySelectorAll('.activity-topics summary')[1].focus()`);
  await press('Enter', 'Enter', 13);
  await until(() => evaluate(`document.querySelectorAll('.activity-topics details')[1].open`));
  await shot('task-references-expanded.png');

  await call('Emulation.setDeviceMetricsOverride', {width: 1000, height: 650, deviceScaleFactor: 2, mobile: false});
  await evaluate(`document.documentElement.style.zoom = '1.3'`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'no horizontal overflow at 130%');
  await shot('task-references-zoom.png');

  await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-contrast', value: 'more'}]});
  await evaluate(`document.documentElement.style.zoom = ''`);
  await call('Emulation.setDeviceMetricsOverride', {width: 1280, height: 820, deviceScaleFactor: 2, mobile: false});
  assert.deepEqual(await evaluate(`[getComputedStyle(document.querySelector('.task-reference')).boxShadow, getComputedStyle(document.querySelector('.task-reference-key')).color]`),
    ['rgba(255, 255, 255, 0.35) 0px 0px 0px 1px inset', 'rgb(237, 237, 237)'], 'increased contrast adds a rim and brings the key to full strength');
  await shot('task-references-contrast.png');
  console.log('PASS: transcript Markdown, issue and task opening, links, code, tables, non-task text, Activity title/summary/topics/decisions, nowrap, clamp, selection, accessible names, keyboard disclosure, 130% zoom and increased contrast.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
