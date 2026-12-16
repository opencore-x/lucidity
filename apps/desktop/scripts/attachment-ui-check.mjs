/** Exercise attachment availability, recovery and expanded images with the production components. */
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
window.imageUrl='data:image/png;base64,'+attachment.preview.dataBase64;
window.calls=[]; window.imageCalls=[]; window.failure='Computer update required. Update Lucidity on your computer to use this feature. Other compatible features remain available.';
window.connected=true; window.reconnect=1; window.retryable=false; window.holdImages=true;
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method,input){
  window.calls.push(method);
  if(method==='loadChatImage'){
    window.imageCalls.push(input.attachment.id);
    if(window.holdImages)await new Promise(resolve=>(window.imageReleases??=[]).push(resolve));
    if(window.failure)return {message:window.failure,retryable:window.retryable};
    if(window.delayImage)await new Promise(resolve=>window.releaseImage=resolve);
    return {url:window.imageUrl};
  }
  if(window.failure)throw Error(window.failure);
  return window.imageUrl;
}};
const {ChatAttachments}=await import('./renderer/ChatAttachments');
const {MessageImages}=await import('./renderer/MessageImages');
const {ExpandableMessage}=await import('./renderer/ExpandableMessage');
const root=createRoot(document.getElementById('root'));
const message='Please review this screenshot and make the unavailable state easier to understand.';
window.renderAttachment=(overrides={},role='user',multiple=false)=>root.render(<main style={{padding:20,maxWidth:780,margin:'0 auto'}}><div className={"message "+role} style={{padding:18,margin:'30px auto'}}><ChatAttachments key={overrides.id||attachment.id} workspaceId="fixture" requestId="request" connected={window.connected} reconnect={window.reconnect} attachments={multiple?[{...attachment,...overrides},{...attachment,id:"second",name:"Second screenshot.png"}]:[{...attachment,...overrides}]}/>{role==='user'?<ExpandableMessage text={message}><p>{message}</p></ExpandableMessage>:<p>{message}</p>}</div></main>);
window.renderImageHistory=()=>root.render(<main className="image-history" style={{height:230,overflow:'auto',padding:20,maxWidth:780,margin:'0 auto'}}>
  <div className="message assistant"><ChatAttachments workspaceId="fixture" requestId="history" attachments={[{...attachment,id:'offscreen',name:'Older screenshot.png'}]}/></div>
  <div style={{height:600}} />
  <div className="message assistant"><ChatAttachments workspaceId="fixture" requestId="recent" attachments={['recent-1','recent-2','recent-3'].map(id=>({...attachment,id,name:id+'.png'}))}/></div>
</main>);
window.renderMessageImage=name=>root.render(<main style={{padding:20,maxWidth:780,margin:'0 auto'}}><div className="message user" style={{padding:18,margin:'30px auto'}}><MessageImages workspaceId="fixture" images={[{requestId:'request',index:0,name,dataUrl:window.imageUrl}]} /><p>{message}</p></div></main>);
window.sampleImage=(width,height)=>{
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const c=canvas.getContext('2d');
  const x=width/1000,y=height/800,fontScale=Math.min(x,y);
  const rect=(left,top,w,h)=>c.fillRect(left*x,top*y,w*x,h*y);
  c.fillStyle='#f3f0e9';rect(0,0,1000,800);
  c.fillStyle='#213943';rect(0,0,1000,116);
  c.fillStyle='#fff';c.font='600 '+44*fontScale+'px system-ui';c.fillText('Studio review',58*x,75*y);
  c.beginPath();c.arc(910*x,58*y,22*fontScale,0,Math.PI*2);c.fill();
  c.fillStyle='#213943';c.font=32*fontScale+'px system-ui';c.fillText('March activity',58*x,184*y);
  for(let row=0;row<5;row++){
    c.fillStyle='#cdd7d1';rect(58,221+row*95,884,72);
    c.fillStyle=['#3d6b69','#465d6c','#8b765a','#526a5f','#6a666e'][row];rect(58,221+row*95,180+row*133,72);
  }
  c.fillStyle='#213943';c.font=22*fontScale+'px system-ui';c.fillText('Synthetic attachment for preview layout',58*x,765*y);
  return canvas.toDataURL();
};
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
  await until(() => evaluate(`window.imageReleases?.length===1`));
  await evaluate(`window.holdImages=false; window.imageReleases.shift()()`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-status').textContent==='Update required'`));
  assert.equal(await evaluate(`window.imageCalls.length`), 1, 'visible image starts without hover');
  assert.equal((await checkLayout()).height, beforeError.height, 'late error does not resize the chip');
  assert.match(await evaluate(`document.querySelector('.chat-image-error').textContent`),/Update Lucidity/);
  assert.equal(await evaluate(`!!document.querySelector('dialog')`), false);
  await evaluate(`document.fonts.ready`);
  await writeFile(path.join(output,'attachment-inline-retry.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate(`window.failure=''`);
  await click('.chat-image-retry');
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='41 KB'`));
  assert.equal(await evaluate(`!!document.querySelector('dialog')`), false, 'Retry does not open the viewer');
  await click('.chat-attachment-open');
  await until(()=>evaluate(`!!document.querySelector('.chat-image-modal[open]')`));
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate(`!document.querySelector('dialog')`));

  await evaluate(`window.connected=false; window.retryable=true; window.failure='Connection interrupted'; window.renderAttachment({id:'reply'},'assistant')`);
  await until(()=>evaluate(`document.querySelector('.message.assistant .chat-attachment-status')?.textContent==='Offline'`));
  const offlineCalls=await evaluate(`window.imageCalls.length`);
  await evaluate(`new Promise(resolve=>setTimeout(resolve,900))`);
  assert.equal(await evaluate(`window.imageCalls.length`),offlineCalls,'offline images do not keep retrying');
  await writeFile(path.join(output,'attachment-offline.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await evaluate(`window.connected=true; window.reconnect++; window.failure=''; window.renderAttachment({id:'reply'},'assistant')`);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='41 KB'`));
  assert.equal(await evaluate(`window.imageCalls.length`), offlineCalls+1, 'daemon reconnect retries without browser network events');
  assert.equal(await evaluate(`!!document.querySelector('dialog')`), false);
  await writeFile(path.join(output,'attachment-recovered.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await click('.chat-attachment-open', false);
  await until(()=>evaluate(`!!document.querySelector('.image-hover-preview')`));
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:4,y:4});

  await evaluate(`window.failure='Transfer interrupted'; window.renderAttachment({id:'weak-link'},'assistant')`);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status')?.textContent==='Interrupted'`));
  await writeFile(path.join(output,'attachment-interrupted.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  await until(()=>evaluate(`window.imageCalls.filter(id=>id==='weak-link').length===3`));
  await evaluate(`new Promise(resolve=>setTimeout(resolve,700))`);
  assert.equal(await evaluate(`window.imageCalls.filter(id=>id==='weak-link').length`),3,'automatic retries have a budget');
  assert.equal(await evaluate(`!!document.querySelector('dialog')`),false);

  await evaluate(`window.holdImages=true; window.failure=''; window.imageCalls=[]; window.renderImageHistory()`);
  await until(()=>evaluate(`window.imageCalls.includes('offscreen')`));
  assert.deepEqual(await evaluate(`window.imageCalls`),['offscreen'],'only viewport images are requested');
  await evaluate(`window.imageReleases.shift()(); document.querySelector('.image-history').scrollTop=900`);
  await until(()=>evaluate(`window.imageCalls.length===3`));
  assert.deepEqual(await evaluate(`window.imageCalls`),['offscreen','recent-1','recent-2'],'only two downloads run at once');
  await evaluate(`window.imageReleases.shift()()`);
  await until(()=>evaluate(`window.imageCalls.length===4`));
  await evaluate(`window.holdImages=false; window.imageReleases.splice(0).forEach(resolve=>resolve())`);
  await until(()=>evaluate(`[...document.querySelectorAll('.chat-attachment-status')].every(node=>node.textContent==='41 KB')`));
  assert.equal(await evaluate(`!!document.querySelector('dialog')`), false);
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
  await evaluate(`window.retryable=false; window.failure='Computer update required. Update Lucidity.';window.renderAttachment({id:'narrow',name:'a'.repeat(160)+'.png'})`);
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:500,deviceScaleFactor:1,mobile:false});
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Update required'`));
  await checkLayout();
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`),true,'long names and Retry fit a narrow conversation');
  assert.equal(await evaluate(`!!document.querySelector('dialog')`),false);
  await evaluate(`window.renderAttachment({id:'deleted',deleted:true})`);
  await until(()=>evaluate(`document.querySelector('.chat-attachment-status').textContent==='Deleted'`));
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open').disabled && !document.querySelector('.chat-attachment-action')`),true);
  const fit = async ({ width, height, name, axis, truncated = false }) => {
    const bounds = await until(() => evaluate(`(() => {
      const dialog = document.querySelector('.chat-image-modal[open]');
      const image = dialog?.querySelector('img');
      if (!image?.naturalWidth) return null;
      const imageRect = image.getBoundingClientRect();
      const button = dialog.querySelector('button').getBoundingClientRect();
      const caption = dialog.querySelector('.chat-image-filename');
      const captionRect = caption.getBoundingClientRect();
      const stem = caption.firstElementChild;
      const extension = caption.lastElementChild;
      return { left:imageRect.left, right:imageRect.right, top:imageRect.top, bottom:imageRect.bottom,
        width:imageRect.width, height:imageRect.height, closeBottom:button.bottom, closeWidth:button.width,
        name:dialog.getAttribute('aria-label'), tooltip:image.title, hasHeading:!!dialog.querySelector('h2'),
        caption:caption.textContent, captionTitle:caption.title, captionFont:getComputedStyle(caption).fontSize,
        truncated:stem.scrollWidth > stem.clientWidth && getComputedStyle(stem).textOverflow === 'ellipsis',
        extension:extension.textContent, extensionFits:extension.scrollWidth <= extension.clientWidth,
        captionFits:captionRect.width > 0 && captionRect.left >= 11 && captionRect.right < button.left && captionRect.bottom < imageRect.top,
        scrolls:dialog.scrollHeight>dialog.clientHeight || dialog.scrollWidth>dialog.clientWidth };
    })()`));
    assert.equal(bounds.name, name);
    assert.equal(bounds.tooltip, name);
    assert.equal(bounds.hasHeading, false);
    assert.equal(bounds.caption, name);
    assert.equal(bounds.captionTitle, name);
    assert.equal(bounds.captionFont, '12px');
    assert.equal(bounds.truncated, truncated);
    assert.ok(bounds.extensionFits && bounds.extension === '.png' && bounds.captionFits,
      'the caption stays visible with its extension beside the close button');
    assert.equal(bounds.scrolls, false);
    assert.ok(bounds.left >= 11 && bounds.right <= width - 11 && bounds.top >= 11 && bounds.bottom <= height - 11);
    assert.ok(bounds.closeWidth >= 32 && bounds.closeBottom < bounds.top, 'close control stays clear of the image');
    if (axis === 'width') assert.ok(bounds.width >= width - 25);
    if (axis === 'height') assert.ok(bounds.height >= height - 65);
    return bounds;
  };
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent',{
      type,key,code:key,windowsVirtualKeyCode:code,text:key==='Enter' && type==='keyDown' ? '\r' : undefined,
    });
  };
  const pointer = (type, x, y) => call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x,y});
  const capture = async name => {
    await writeFile(path.join(output,name),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  };
  const closed = async selector => {
    await until(() => evaluate(`!document.querySelector('.chat-image-modal')`));
    assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`), true);
  };
  const wideName = 'Studio review - wide desktop activity, sidebar settings and expanded details for the latest design walkthrough.png';
  await call('Emulation.setDeviceMetricsOverride',{width:1800,height:1020,deviceScaleFactor:1,mobile:false});
  await evaluate(`window.failure=''; window.delayImage=true; window.imageUrl=window.sampleImage(2600,1260);
    window.renderAttachment({id:'wide-preview',name:${JSON.stringify(wideName)}})`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.getAttribute('aria-label') === ${JSON.stringify('Open '+wideName)}`));
  await evaluate(`document.querySelector('.chat-attachment-open').focus()`);
  await key('Enter', 13);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open').getAttribute('aria-busy')==='true' && !!window.releaseImage`));
  await evaluate(`window.delayImage=false; window.releaseImage()`);
  const wide = await fit({width:1800,height:1020,name:wideName,axis:'width',truncated:true});
  assert.ok(Math.abs(wide.width / wide.height - 2600 / 1260) < .01);
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Close dialog');
  await capture('code-image-wide.png');
  await pointer('mousePressed', 80, wide.top + 100);
  await pointer('mouseReleased', 80, wide.top + 100);
  assert.equal(await evaluate(`!!document.querySelector('.chat-image-modal[open]')`), true, 'clicking the image keeps it open');
  await pointer('mousePressed', 80, wide.top + 100);
  await pointer('mouseMoved', 4, 4);
  await pointer('mouseReleased', 4, 4);
  assert.equal(await evaluate(`!!document.querySelector('.chat-image-modal[open]')`), true, 'dragging out of the image does not dismiss it');
  await key('Escape', 27);
  await closed('.chat-attachment-open');

  const portraitName = 'Portrait preview of activity and settings, with expanded task details for the design walkthrough.png';
  await evaluate(`window.imageUrl=window.sampleImage(900,1600); window.renderMessageImage(${JSON.stringify(portraitName)})`);
  await until(() => evaluate(`!!document.querySelector('.message-image-open:not(.chat-attachment-open)')`));
  await click('.message-image-open');
  const portrait = await fit({width:1800,height:1020,name:portraitName,axis:'height',truncated:true});
  assert.ok(Math.abs(portrait.width / portrait.height - 900 / 1600) < .01);
  await capture('code-image-portrait.png');
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:500,deviceScaleFactor:1.3,mobile:false});
  const narrow = await fit({width:320,height:500,name:portraitName,axis:'height',truncated:true});
  assert.ok(Math.abs(narrow.width / narrow.height - 900 / 1600) < .01);
  await capture('code-image-narrow.png');
  await click('.chat-image-modal button');
  await closed('.message-image-open');

  const smallName = 'Small sketch.png';
  await evaluate(`window.imageUrl=window.sampleImage(176,104); window.renderMessageImage(${JSON.stringify(smallName)})`);
  await until(() => evaluate(`document.querySelector('.message-image-open')?.getAttribute('aria-label') === 'Open Small sketch.png'`));
  await click('.message-image-open');
  const small = await fit({width:320,height:500,name:smallName});
  assert.deepEqual([small.width,small.height], [176,104]);
  await capture('code-image-small.png');
  await pointer('mousePressed', 4, 4);
  await pointer('mouseReleased', 4, 4);
  await closed('.message-image-open');
  for (const [name, mediaType, content] of [['Report.pdf', 'application/pdf', 'iframe'], ['Walkthrough.webm', 'video/webm', 'video']]) {
    await evaluate(`window.renderAttachment(${JSON.stringify({id:name,name,mediaType})})`);
    await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.getAttribute('aria-label') === ${JSON.stringify('Open '+name)}`));
    await click('.chat-attachment-open');
    await until(() => evaluate(`!!document.querySelector('.message-image-modal[open] ${content}')`));
    assert.equal(await evaluate(`document.querySelector('.message-image-modal h2').textContent`), name);
    await click('.message-image-modal button');
    await until(() => evaluate(`!document.querySelector('.message-image-modal')`));
  }
  console.log('PASS: expanded images fit wide, tall and narrow viewports, keep visible filename captions and extensions, and preserve small image dimensions, focus and dismissal. PDF and video retain their existing dialogs.');
  console.log('PASS: compact inline chips for user and assistant text, icons without thumbnails, hover preview, single-line sizes and errors, wrapped chips, inline retry, bounded backoff and concurrency, visibility loading, reconnect, save retry, narrow filenames, focus restoration and deletion.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
