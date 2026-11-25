/** Exercise attachment availability and recovery with the production component. */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.resolve(root, '../../.context/attachment-ui');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'chrome-'));
const fixture = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import './renderer/styles.css';
const attachment={id:'fixture',name:'Screenshot 2026-11-22 at 6.19.27 PM.png',mediaType:'image/png',size:42000,sha256:'a'.repeat(64),origin:'upload',preview:{dataBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jHXsAAAAASUVORK5CYII='}};
window.calls=[]; window.failure='Computer update required. Update Lucidity on your computer to use this feature. Other compatible features remain available.';
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method){window.calls.push(method);if(window.failure)throw Error(window.failure);return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jHXsAAAAASUVORK5CYII='}};
const {ChatAttachments}=await import('./renderer/ChatAttachments');
const {ExpandableMessage}=await import('./renderer/ExpandableMessage');
const root=createRoot(document.getElementById('root'));
const message='Please review this screenshot and make the unavailable state easier to understand.';
window.renderAttachment=(overrides={},role='user',multiple=false)=>root.render(<main style={{padding:20,maxWidth:780,margin:'0 auto'}}><div className={"message "+role} style={{padding:18,margin:'30px auto'}}><ChatAttachments key={overrides.id||attachment.id} workspaceId="fixture" requestId="request" attachments={multiple?[{...attachment,...overrides},{...attachment,id:"second",name:"Second screenshot.png"}]:[{...attachment,...overrides}]}/>{role==='user'?<ExpandableMessage text={message}><p>{message}</p></ExpandableMessage>:<p>{message}</p>}</div></main>);
window.renderAttachment();
`;

await build({ stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',outfile:path.join(output,'fixture.js'),platform:'browser',format:'esm',loader:{'.woff2':'file','.woff':'file','.ttf':'file','.svg':'file'} });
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
  const click = async (selector, press = true) => {
    const {x, y} = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)}); element.scrollIntoView({block:'nearest'});
      const bounds = element.getBoundingClientRect(); return {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
    })()`);
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', x:0, y:0});
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', x, y});
    if (!press) return;
    await call('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, x, y});
    await call('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, x, y});
  };

  const layout = () => evaluate(`(() => {
    const body = document.querySelector('.message p');
    const range = document.createRange(); range.setStart(body.firstChild,0); range.setEnd(body.firstChild,1);
    const firstLetter = range.getBoundingClientRect();
    const status = document.querySelector('.chat-attachment-status').getBoundingClientRect();
    const name = document.querySelector('.message-image-name').getBoundingClientRect();
    const chip = document.querySelector('.chat-attachment').getBoundingClientRect();
    return {height:chip.height, inline:firstLetter.left>=chip.right && firstLetter.top<chip.bottom,
      statusInline:status.left>=name.right && status.top<name.bottom,
      statusInside:status.left>=chip.left && status.right<=chip.right && status.bottom<=chip.bottom,
      fits:document.documentElement.scrollWidth<=innerWidth};
  })()`);
  const checkLayout = async (inline = false) => {
    const bounds = await layout();
    assert.ok(bounds.height <= 32 && bounds.statusInline, 'icon, filename and status fit in one compact line');
    if (inline) assert.ok(bounds.inline, 'message text follows the chip on the same line when space permits');
    assert.ok(bounds.statusInside && bounds.fits, 'availability status stays inside the chip without overflow');
    assert.equal(await evaluate(`document.querySelectorAll('.chat-attachment-open img').length`),0,'preview data never adds a thumbnail to the chip');
    assert.equal(await evaluate(`!!document.querySelector('.chat-attachment-open > svg')`),true,'chip keeps its file type icon');
    return bounds;
  };

  await call('Emulation.setDeviceMetricsOverride', {width: 840, height: 360, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`!!document.querySelector('.chat-attachment-open')`));
  assert.equal(await evaluate(`!!document.querySelector('.chat-attachment-action')`), false, 'images open from the chip without a separate download action');
  const beforeError = await checkLayout(true);
  await click('.chat-attachment-open', false);
  await until(() => evaluate(`document.querySelector('.chat-attachment-status').textContent==='Update required'`));
  assert.equal((await checkLayout(true)).height, beforeError.height, 'late error status does not increase chip height');
  assert.equal(await evaluate(`document.querySelector('.message.user').textContent.includes('Other compatible features')`), false, 'compatibility detail stays out of the transcript');
  assert.equal(await evaluate(`document.querySelector('.message.user').textContent.includes('Retry')`), false);
  const calls=await evaluate('window.calls.length');
  await click('.chat-attachment-open', false);
  assert.equal(await evaluate('window.calls.length'),calls,'hover does not retry a failed request');
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:4,y:4});
  await evaluate('document.fonts.ready');
  await writeFile(path.join(output,'attachment-unavailable.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.chat-attachment-open');
  await until(()=>evaluate(`!!document.querySelector('dialog[open]')`));
  assert.match(await evaluate(`document.querySelector('dialog').textContent`),/Update Lucidity on the computer holding this file/);
  assert.equal(await evaluate('window.calls.length'),calls,'opening details never retries');
  await evaluate(`window.failure=''`);
  await click('dialog footer button');
  await until(()=>evaluate(`!!document.querySelector('.message-image-modal[open]')`));
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-status').textContent`),'41 KB');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate(`!document.querySelector('dialog')`));
  await evaluate(`window.renderAttachment({id:'reply'},'assistant')`);
  await until(()=>evaluate(`!!document.querySelector('.message.assistant')`));
  await checkLayout(true);
  await click('.chat-attachment-open', false);
  await until(()=>evaluate(`!!document.querySelector('.image-hover-preview')`));
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:4,y:4});
  await evaluate(`window.renderAttachment({id:'document',name:'Report.pdf',mediaType:'application/pdf'})`);
  await until(()=>evaluate(`!!document.querySelector('.chat-attachment-action')`));
  await evaluate(`window.failure='Computer is offline. Reconnect to save this file.'`);
  await click('.chat-attachment-action');
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Unavailable'`));
  await checkLayout();
  await click('.chat-attachment-action');
  assert.match(await evaluate(`document.querySelector('dialog').textContent`),/Computer is offline/);
  await evaluate(`window.failure=''`);
  await click('dialog footer button');
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='41 KB'`));
  assert.equal(await evaluate('window.calls.at(-1)'),'saveChatAttachment','retry repeats the failed save operation');
  assert.equal(await evaluate(`!!document.querySelector('dialog')`),false);
  await evaluate(`window.failure='Computer update required. Update Lucidity.';window.renderAttachment({id:'narrow',name:'a'.repeat(160)+'.png'})`);
  await until(()=>evaluate(`document.querySelector('.message-image-name').textContent.startsWith('aaaa')`));
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:500,deviceScaleFactor:1,mobile:false});
  await click('.chat-attachment-open', false);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Update required'`));
  await checkLayout();
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`),true,'long names fit a narrow conversation');
  await click('.chat-attachment-open');
  assert.equal(await evaluate(`document.querySelector('dialog').getBoundingClientRect().right <= innerWidth`),true);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate(`!document.querySelector('dialog')`));
  assert.equal(await evaluate(`document.activeElement.matches('.chat-attachment-open')`),true,'closing details restores keyboard focus');
  await evaluate(`window.renderAttachment({id:'assistant'},'assistant',true)`);
  await until(()=>evaluate(`document.querySelectorAll('.chat-attachment').length===2`));
  await click('.chat-attachment-open', false);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Update required'`));
  await checkLayout();
  await evaluate(`window.renderAttachment({id:'deleted',deleted:true})`);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Deleted'`));
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open').disabled && !document.querySelector('.chat-attachment-action')`),true);
  console.log('PASS: compact inline chips for user and assistant text, icons without thumbnails, hover preview, single-line sizes and errors, wrapped chips, compact update state, details, explicit recovery, save retry, no hover retry, narrow filenames, focus restoration and deletion.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
