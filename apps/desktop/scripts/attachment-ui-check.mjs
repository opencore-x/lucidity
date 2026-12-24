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
window.calls=[]; window.imageCalls=[]; window.failure='';
window.fileCalls=[]; window.invalidFiles=[];
window.retryable=false; window.holdImages=false; window.revealAvailable=true;
window.lucidityCode={platform:'darwin',subscribe(){return()=>{}},async request(method,input){
  window.calls.push(method);
  if(method==='loadChatImage'){
    window.imageCalls.push(input.attachment.id);
    if(window.holdImages)await new Promise(resolve=>(window.imageReleases??=[]).push(resolve));
    if(window.failure)return {message:window.failure,retryable:window.retryable};
    return {url:window.imageUrl};
  }
  if(window.failure)throw Error(window.failure);
  if(method==='revealChatAttachment')return window.revealAvailable;
  if(['chatAttachmentFileMenu','dragChatAttachment'].includes(method)){
    window.fileCalls.push([method,input.attachment.id]);
    return !window.invalidFiles.includes(input.attachment.id);
  }
  if(method==='quickLookAttachment')return true;
  if(['exportMessageImage','saveChatAttachment','copyChatImage'].includes(method))return true;
  return window.imageUrl;
}};
const {ChatAttachments}=await import('./renderer/ChatAttachments');
const {MessageImages}=await import('./renderer/MessageImages');
const {ExpandableMessage}=await import('./renderer/ExpandableMessage');
const root=createRoot(document.getElementById('root'));
const message='Please review this screenshot and make the unavailable state easier to understand.';
window.renderAttachment=(overrides={},role='user',multiple=false)=>root.render(<main style={{padding:20,maxWidth:780,margin:'0 auto'}}><div className={"message "+role} style={{padding:18,margin:'30px auto'}}><ChatAttachments key={overrides.id||attachment.id} workspaceId="fixture" requestId="request" local={window.local===true} attachments={multiple?[{...attachment,...overrides},{...attachment,id:"second",name:"Second screenshot.png",origin:overrides.origin??attachment.origin}]:[{...attachment,...overrides}]}/>{role==='user'?<ExpandableMessage text={message}><p>{message}</p></ExpandableMessage>:<p>{message}</p>}</div></main>);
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
attachment.preview.dataBase64=window.sampleImage(128,80).split(',')[1];
window.renderAttachment({},'user',true);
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
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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

  const capture = async name => {
    await evaluate('document.fonts.ready');
    await writeFile(path.join(output,name),Buffer.from((await call('Page.captureScreenshot')).data,'base64'));
  };
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent',{
      type,key,code:key === ' ' ? 'Space' : key,windowsVirtualKeyCode:code,text:key==='Enter' && type==='keyDown' ? '\r' : undefined,
    });
  };
  const selector = (label) => 'button[aria-label='+JSON.stringify(label)+']';
  const settle = () => evaluate('new Promise(resolve=>setTimeout(resolve,220))');

  await call('Emulation.setDeviceMetricsOverride', {width: 1000, height: 640, deviceScaleFactor: 1, mobile: false});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
  await until(() => evaluate(`!!document.querySelector('.chat-attachment-open')`));
  await checkLayout(true);
  assert.equal(await evaluate(`document.querySelectorAll('button[title="Download"]').length`), 2);
  await click('.chat-attachment-open', false);
  await until(() => evaluate(`!!document.querySelector('.image-hover-preview img')`));
  assert.deepEqual(await evaluate('window.imageCalls'), [], 'mount and thumbnail hover never request originals');
  await evaluate('window.imageUrl=window.sampleImage(2400,1600); window.holdImages=true');
  await click('.chat-attachment-open');
  await until(() => evaluate(`window.imageReleases?.length===1 && document.querySelector('.chat-image-modal img')?.naturalWidth===128`));
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Close dialog');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector('Previous image'))}).ariaDisabled`), 'true');
  assert.deepEqual(await evaluate('window.imageCalls'), ['fixture'], 'opening fetches only the current original');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.chat-image-filename .chat-image-loading')).display`), 'block');
  await capture('attachment-viewer-loading.png');
  await evaluate('window.holdImages=false; window.imageReleases.shift()()');
  await until(() => evaluate(`document.querySelector('.chat-image-stage img')?.naturalWidth===2400 && !document.querySelector('.chat-image-stage[data-loading]')`));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector('Reset zoom'))}).textContent`), '100%');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.chat-image-filename .chat-image-loading')).display`), 'none');
  await capture('attachment-viewer-wide.png');
  await key('ArrowLeft', 37);
  assert.equal(await evaluate(`document.querySelector('.chat-image-navigation span').textContent`),'1 of 2');
  await key('ArrowRight', 39);
  assert.equal(await evaluate(`document.querySelector('.chat-image-modal').ariaLabel`),'Second screenshot.png');
  await until(() => evaluate(`document.querySelector('.chat-image-stage img')?.naturalWidth===2400 && !document.querySelector('.chat-image-stage[data-loading]')`));
  await key('ArrowRight', 39);
  assert.equal(await evaluate(`document.querySelector('.chat-image-navigation span').textContent`),'2 of 2');
  await click(selector('Previous image'));
  assert.equal(await evaluate(`document.querySelector('.chat-image-navigation span').textContent`),'1 of 2');
  assert.deepEqual(await evaluate('window.imageCalls'), ['fixture', 'second'], 'returning to an opened image reuses its original');

  await click(selector('Zoom in'));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector('Reset zoom'))}).textContent`), '125%');
  await capture('attachment-viewer-zoom.png');
  await click(selector('Zoom in'));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector('Reset zoom'))}).textContent`), '150%');
  assert.ok(await evaluate(`(() => { const stage=document.querySelector('.chat-image-stage'); return stage.scrollWidth>stage.clientWidth && stage.scrollHeight>stage.clientHeight; })()`));
  const point = await evaluate(`(() => { const rect=document.querySelector('.chat-image-stage').getBoundingClientRect(); return {x:Math.round(rect.x+200),y:Math.round(rect.y+150)}; })()`);
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',buttons:1,x:point.x-60,y:point.y-40});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:point.x-60,y:point.y-40});
  assert.ok(await evaluate(`document.querySelector('.chat-image-stage').scrollLeft>0 && document.querySelector('.chat-image-stage').scrollTop>0`),'pointer drag pans the zoomed image');
  await click(selector('Zoom out'));
  await click(selector('Zoom out'));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector('Reset zoom'))}).textContent`), '100%');
  assert.equal(await evaluate(`document.querySelector('.chat-image-stage img').naturalWidth`), 2400);
  await click('.chat-image-tools button:nth-of-type(4)');
  await until(() => evaluate(`document.querySelector('.chat-image-notice')?.textContent.includes('Image copied')`));
  assert.equal(await evaluate('window.calls.at(-1)'),'copyChatImage');
  await click('.chat-image-tools button:last-of-type');
  await until(() => evaluate(`document.querySelector('.chat-image-notice')?.textContent.includes('File saved')`));
  assert.equal(await evaluate('window.calls.at(-1)'),'saveChatAttachment');
  await key('Escape', 27);
  await until(() => evaluate(`!document.querySelector('dialog')`));
  assert.equal(await evaluate(`document.activeElement.matches('.chat-attachment-open')`),true);

  await evaluate(`window.holdImages=true; window.renderAttachment({id:'late',preview:undefined},'user',true)`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel.startsWith('Open Screenshot') && !document.querySelector('button[title="Show in Finder"]')`));
  await click('.chat-attachment-open');
  await until(() => evaluate(`window.imageReleases?.length===1`));
  await key('ArrowRight', 39);
  await until(() => evaluate(`window.imageReleases?.length===2`));
  await evaluate(`window.holdImages=false; window.imageUrl=window.sampleImage(1200,800); window.imageReleases.pop()()`);
  await until(() => evaluate(`document.querySelector('.chat-image-stage img')?.naturalWidth===1200`));
  await evaluate(`window.imageUrl=window.sampleImage(2400,1600); window.imageReleases.shift()()`);
  await settle();
  assert.equal(await evaluate(`document.querySelector('.chat-image-stage img').alt`), 'Second screenshot.png');
  assert.equal(await evaluate(`document.querySelector('.chat-image-stage img').naturalWidth`), 1200, 'a late original cannot replace the next image');
  await key('Escape', 27);
  await evaluate(`window.renderAttachment({},'user',true)`);
  await until(() => evaluate(`!!document.querySelector('button[title="Download"]')`));
  await click('button[title="Download"]');
  await until(() => evaluate(`!!document.querySelector('button[title="Show in Finder"]')`));

  await click('button[title="Show in Finder"]');
  await until(() => evaluate("window.calls.at(-1)==='revealChatAttachment'"));
  await settle();
  await evaluate('window.revealAvailable=false');
  await click('button[title="Show in Finder"]');
  await until(() => evaluate(`document.querySelector('.chat-image-error')?.textContent.includes('moved or changed')`));
  assert.ok(await evaluate(`!document.querySelector('button[title="Show in Finder"]')`));

  await evaluate(`window.local=true; window.failure='The computer is offline. Try again when it reconnects.';
    window.renderAttachment({id:'narrow',name:'An unusually long attachment name '.repeat(5)+'.png'},'assistant',true)`);
  await call('Emulation.setDeviceMetricsOverride', {width: 320, height: 500, deviceScaleFactor: 1.3, mobile: false});
  await until(() => evaluate(`!!document.querySelector('button[title="Save As"]')`));
  await checkLayout();
  await click('.chat-attachment-open');
  await until(() => evaluate(`document.querySelector('.chat-image-notice')?.textContent.includes('offline')`));
  assert.ok(await evaluate(`(() => {
    const d=document.querySelector('.chat-image-modal'); const rect=d.getBoundingClientRect();
    return rect.left>=11 && rect.right<=innerWidth-11 &&
      document.querySelector('.chat-image-tools button:last-child').getBoundingClientRect().right<=innerWidth;
  })()`), 'all essential controls fit on narrow view');
  await capture('attachment-viewer-narrow-error.png');
  await evaluate('window.failure=""');
  await click('.chat-image-notice button');
  await until(() => evaluate(`document.querySelector('.chat-image-stage img')?.naturalWidth===2400`));
  await key('Escape', 27);
  await evaluate(`window.renderAttachment({id:'deleted',deleted:true})`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-status')?.textContent==='Deleted'`));
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open').disabled && !document.querySelector('.chat-attachment-action')`),true);

  await evaluate(`window.imageUrl=window.sampleImage(176,104); window.renderMessageImage('Small sketch.png')`);
  await until(() => evaluate(`!!document.querySelector('.message-image-open')`));
  await click('.message-image-open');
  await until(() => evaluate(`document.querySelector('.chat-image-stage img')?.naturalWidth === 176`));
  assert.deepEqual(await evaluate(`(() => { const box=document.querySelector('.chat-image-stage img').getBoundingClientRect(); return [box.width,box.height]; })()`),[176,104]);
  await click('.chat-image-tools button:last-of-type');
  await until(() => evaluate("window.calls.at(-1)==='exportMessageImage'"));
  await key('Escape', 27);
  for (const [name, mediaType, content] of [['Report.pdf', 'application/pdf', 'iframe'], ['Walkthrough.webm', 'video/webm', 'video']]) {
    await evaluate(`window.renderAttachment(${JSON.stringify({id:name,name,mediaType})})`);
    await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.getAttribute('aria-label') === ${JSON.stringify('Open '+name)}`));
    await click('.chat-attachment-open');
    await until(() => evaluate(`!!document.querySelector('.message-image-modal[open] ${content}')`));
    await click('.message-image-modal button');
    await until(() => evaluate(`!document.querySelector('.message-image-modal')`));
  }
  await evaluate(`window.renderAttachment({id:'zip',name:'Reports.zip',mediaType:'application/zip'})`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel==='Save As Reports.zip'`));
  await click('.chat-attachment-open');
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel==='Show in Finder Reports.zip'`));
  await click('.chat-attachment-open');
  assert.equal(await evaluate('window.calls.at(-1)'),'revealChatAttachment');
  await evaluate(`window.revealAvailable=true; window.renderAttachment({id:'generated-zip',name:'Build reports.zip',mediaType:'application/zip',origin:'generated'})`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel==='Show in Finder Build reports.zip'`));
  await click('.chat-attachment-open');
  await until(() => evaluate("window.calls.at(-1)==='revealChatAttachment'"));
  await click('button[title="File actions"]');
  await until(() => evaluate("window.calls.at(-1)==='chatAttachmentFileMenu'"));
  await evaluate(`document.querySelector('.chat-attachment-open').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`);
  await until(() => evaluate("window.calls.at(-1)==='dragChatAttachment'"));
  await evaluate('window.revealAvailable=false');
  await click('.chat-attachment-open');
  await until(() => evaluate(`document.querySelector('.chat-image-error')?.textContent.includes('original is unavailable')`));
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel`), 'Save As Build reports.zip');
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open').draggable || !!document.querySelector('button[title="File actions"]')`), false);
  await checkLayout();
  await capture('attachment-local-source-changed.png');
  const afterMissing = await evaluate('window.calls.length');
  await click('.chat-attachment-open');
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel==='Show in Finder Build reports.zip'`));
  assert.deepEqual(await evaluate(`window.calls.slice(${afterMissing})`), ['saveChatAttachment']);
  assert.equal(await evaluate(`document.querySelector('.chat-attachment-open').draggable && !!document.querySelector('button[title="File actions"]')`), true);
  await evaluate('window.revealAvailable=true');
  await click('.chat-attachment-open');
  await until(() => evaluate("window.calls.at(-1)==='revealChatAttachment'"));
  await evaluate(`window.renderAttachment({id:'generated-report',name:'Field notes.txt',mediaType:'text/plain',origin:'generated'})`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.getAttribute('aria-keyshortcuts')==='Space'`));
  await evaluate(`document.querySelector('.chat-attachment-open').focus()`);
  await key(' ',32);
  await until(() => evaluate("window.calls.at(-1)==='quickLookAttachment'"));
  assert.ok(await evaluate(`document.activeElement.matches('.chat-attachment-open') && !document.querySelector('dialog')`));
  await capture('attachment-local-keyboard.png');
  await evaluate(`window.renderAttachment({id:'viewer-generated',name:'Generated image.png',origin:'generated'},'user',true)`);
  await until(() => evaluate(`document.querySelector('.chat-attachment-open')?.ariaLabel==='Open Generated image.png'`));
  const beforeViewer = await evaluate('window.calls.length');
  await click('.chat-attachment-open');
  const viewerMenu = '.chat-image-tools button[title="File actions"]';
  await until(() => evaluate(`document.querySelector('${viewerMenu}')?.ariaLabel==='File actions for Generated image.png' && !document.querySelector('.chat-image-stage[data-loading]')`));
  assert.deepEqual(await evaluate(`window.calls.slice(${beforeViewer})`), ['loadChatImage'], 'opening an image loads its original without invoking file actions');
  await click(viewerMenu);
  await until(() => evaluate(`window.fileCalls.at(-1)?.[1]==='viewer-generated'`));
  await click(selector('Next image'));
  await until(() => evaluate(`document.querySelector('${viewerMenu}')?.ariaLabel==='File actions for Second screenshot.png' && !document.querySelector('.chat-image-stage[data-loading]')`));
  await click(viewerMenu);
  await until(() => evaluate(`window.fileCalls.at(-1)?.[1]==='second'`));
  await evaluate(`document.querySelector('${viewerMenu}').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`);
  await until(() => evaluate(`window.fileCalls.at(-1)?.join('/')==='dragChatAttachment/second'`));
  await key('ArrowLeft', 37);
  await until(() => evaluate(`document.querySelector('${viewerMenu}')?.ariaLabel==='File actions for Generated image.png'`));
  await evaluate(`window.invalidFiles=['viewer-generated'];`);
  await evaluate(`document.querySelector('${viewerMenu}').focus()`);
  await key('Enter', 13);
  await until(() => evaluate(`window.fileCalls.at(-1)?.join('/')==='chatAttachmentFileMenu/viewer-generated'`));
  await until(() => evaluate(`document.querySelector('.chat-image-notice')?.textContent.includes('original is unavailable')`));
  assert.equal(await evaluate(`!!document.querySelector('${viewerMenu}')`), false);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Save As');
  await capture('attachment-viewer-source-changed.png');
  await click(selector('Next image'));
  await until(() => evaluate(`document.querySelector('${viewerMenu}')?.ariaLabel==='File actions for Second screenshot.png'`));
  await capture('attachment-viewer-file-actions.png');
  await click(selector('Previous image'));
  assert.equal(await evaluate(`!!document.querySelector('${viewerMenu}')`), false, 'an unavailable image stays unavailable after navigation');
  await click('.chat-image-tools button:last-child');
  await until(() => evaluate(`document.querySelector('${viewerMenu}')?.ariaLabel==='File actions for Generated image.png'`));
  await key('Escape', 27);
  await until(() => evaluate(`document.activeElement.matches('.chat-attachment-open') && !document.querySelector('dialog')`));
  console.log('PASS: attachment viewer and narrow states, chat and viewer file actions, Space focus, and save then reveal after missing originals.');
} finally { socket?.close(); const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; server.close(); await rm(profile, {recursive: true, force: true, maxRetries: 4, retryDelay: 200}); }
