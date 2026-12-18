import { serve } from '@hono/node-server';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createEarlyPreviewRouter } from '../dist/routes/earlyPreview.js';
import { resetRateLimits } from '../dist/lib/rateLimit.js';
import information from '../dist/routes/publicInformation.js';
import approval from '../dist/routes/computerApproval.js';
import tasks from '../dist/routes/taskShareLanding.js';
import { publicHandoffPage } from '../dist/routes/publicHandoff.js';

process.env.CLERK_PUBLISHABLE_KEY =
  'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
process.env.LUCIDITY_MAC_DOWNLOADS_ENABLED = '1';
let failSignup = false;
const savedRequests = [];
const app = new Hono()
  .route(
    '/early-preview',
    createEarlyPreviewRouter(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (failSignup) throw Error('Storage fixture unavailable');
      savedRequests.push(request);
    }),
  )
  .route('/', information)
  .route('/connect-computer', approval)
  .route('/task', tasks);
app.get('/invitation-fixture', (c) =>
  c.html(
    publicHandoffPage({
      heading: 'You’re invited to Fieldnotes',
      detail:
        'Alex invited you to the Fieldnotes project. Open Lucidity to review the invitation.',
      deepLink: 'lucidity://invite/showcase',
    }),
  ),
);
const server = serve({ fetch: app.fetch, port: 4829, hostname: '127.0.0.1' });
const output = path.resolve('.context/website-release');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'public-chrome-'));
const child = spawn(
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const until = async (check) => {
  for (let n = 0; n < 200; n++) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error('Timed out');
};
let socket;
try {
  const port = await until(async () => {
    try {
      return (
        await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')
      ).split('\n')[0];
    } catch {
      return null;
    }
  });
  const page = (
    await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  ).find((p) => p.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    socket.onopen = r;
    socket.onerror = j;
  });
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const d = JSON.parse(data),
      p = pending.get(d.id);
    if (p) {
      pending.delete(d.id);
      d.error ? p.reject(d.error) : p.resolve(d.result);
    }
  };
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      socket.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expression) => {
    const r = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  await call('Page.enable');
  await call('Fetch.enable', { patterns: [{ urlPattern: '*clerk*/npm/*' }] });
  // Clerk is stubbed below; do not contact the real authentication service.
  socket.addEventListener('message', ({ data }) => {
    const event = JSON.parse(data);
    if (event.method === 'Fetch.requestPaused')
      call('Fetch.fulfillRequest', {
        requestId: event.params.requestId,
        responseCode: 200,
        body: '',
      });
  });
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
window.__violations=[];addEventListener('securitypolicyviolation',e=>__violations.push(e.violatedDirective));
const scenario=new URL(location.href).searchParams.get('scenario');
window.__fail=scenario==='error';
const user={id:'demo',primaryEmailAddress:{emailAddress:'alex@example.test'}};
window.Clerk={user,session:['signedout','auth-error'].includes(scenario)?null:{id:'demo',status:'active',user,getToken:async()=>'fixture'},
load:async(options)=>{window.__appearance=options.appearance;if(scenario==='auth-error')throw Error('offline');},
addListener:()=>{},mountSignIn:(element)=>{element.innerHTML='<div class="card"><h1>Sign-in provider fixture</h1><p>This browser review does not exercise the external authentication widget.</p></div>';},unmountSignIn:()=>{},mountSignUp:(element)=>{element.innerHTML='<h1>Create your account</h1>';},unmountSignUp:()=>{},signOut:async()=>{}};
if(['signedout','auth-error'].includes(scenario))Clerk.user=null;
const realFetch=window.fetch;
window.fetch=async(url,options)=>{
if(!String(url).startsWith('/api/auth/computers'))return realFetch(url,options);
if(window.__fail)return Response.json({error:'fixture failure'},{status:500});
if(String(url).endsWith('/inspect'))return scenario==='expired'?Response.json({}, {status:410}):Response.json({name:'Studio Mac',code:'ABCDEF012345ABCDEF012345'});
if(options?.method==='POST'||options?.method==='DELETE')return Response.json({});
return Response.json(scenario==='empty'?[]:[{id:'demo',name:'Studio Mac',createdAt:'2026-12-03T09:00:00Z'}]);
};`,
  });
  const shot = async (name) => {
    const m = await call('Page.getLayoutMetrics');
    await writeFile(
      path.join(output, name + '.png'),
      Buffer.from(
        (
          await call('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: true,
            clip: {
              x: 0,
              y: 0,
              width: m.cssContentSize.width,
              height: m.cssContentSize.height,
              scale: 1,
            },
          })
        ).data,
        'base64',
      ),
    );
  };
  const pages = [
    ['about', '/about'],
    ['early-access', '/early-access'],
    ['privacy', '/privacy'],
    ['terms', '/terms'],
    ['task', '/task/01a18632-3af2-7971-99e0-9ef5dc9a5b37'],
    ['invite', '/invitation-fixture'],
    ...[
      'connected',
      'empty',
      'signedout',
      'auth-error',
      'approve',
      'expired',
      'error',
    ].map((s) => [
      s,
      `/connect-computer?scenario=${s}${['approve', 'expired'].includes(s) ? '#code=ABCDEF012345ABCDEF012345' : ''}`,
    ]),
  ];
  for (const [name, route] of pages) {
    resetRateLimits();
    await call('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await call('Page.navigate', { url: 'http://localhost:4829' + route });
    await until(() =>
      ev('document.readyState==="complete" && !!document.querySelector("h1")'),
    );
    await ev('document.fonts.ready');
    if (name === 'about' || name === 'early-access') await ev('Promise.all(document.getAnimations().map(animation => animation.finished))');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(await ev('document.fonts.check("16px Geist")'), true);
    assert.deepEqual(await ev('__violations'), [], name + ' CSP');
    assert.equal(
      await ev('getComputedStyle(document.body).backgroundColor'),
      'rgb(16, 18, 17)',
    );
    assert.equal(await ev('!!document.querySelector("#main")'), true);
    for (const width of [320, 390, 768, 1440]) {
      await call('Emulation.setDeviceMetricsOverride', {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
      });
      assert.equal(
        await ev('document.documentElement.scrollWidth <= innerWidth'),
        true,
        `${name}: overflow at ${width}`,
      );
      if (name === 'signedout' && width <= 760) {
        const buttons = await ev('[...document.querySelectorAll(".download-platform")].map(e=>({width:e.getBoundingClientRect().width,container:e.parentElement.getBoundingClientRect().width}))');
        assert.equal(buttons.length, 2);
        for (const button of buttons) assert.equal(button.width, button.container, `full-width download at ${width}`);
      }
      if ([390, 1440].includes(width)) await shot(`public-${name}-${width}`);
    }
    if (name === 'about' || name === 'early-access') {
      const savedBefore = savedRequests.length;
      assert.equal(await ev('document.querySelector("input[name=willingToTest]").checked'), false);
      await ev('document.querySelector("input[name=willingToTest]").focus()');
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      assert.equal(await ev('document.querySelector("input[name=willingToTest]").checked'), true);
      await ev('document.querySelector("#email").value="not-an-email"');
      assert.equal(
        await ev('document.querySelector("#email").validity.valid'),
        false,
      );
      await ev(
        'document.querySelector("#email").checkValidity()',
      );
      assert.equal(await ev('document.querySelector("#email").getAttribute("aria-invalid")'), 'true');
      await ev(
        'document.querySelector("#email").value="preview@example.com";document.querySelector("#email").dispatchEvent(new Event("input"));document.querySelector("#preview-form").requestSubmit()',
      );
      assert.equal(
        await ev('document.querySelector("legend").textContent'),
        'Choose at least one device to preview.',
      );
      if (name === 'early-access') {
        assert.equal(await ev('document.querySelector("fieldset").getAttribute("aria-invalid")'), 'true');
        await shot('public-preview-validation');
      }
      failSignup = true;
      await ev(
        'document.querySelector("input[name=willingToTest]").checked=true;document.querySelector("input[value=iOS]").click();document.querySelector("input[value=Android]").click();document.querySelector("#preview-form").requestSubmit()',
      );
      assert.equal(
        await ev('document.querySelector("#preview-form button").disabled'),
        true,
      );
      await until(() =>
        ev('!document.querySelector("#preview-form button").disabled'),
      );
      assert.match(
        await ev('document.querySelector("#form-status").textContent'),
        /couldn’t save/,
      );
      assert.equal(
        await ev('document.querySelector("#email").value'),
        'preview@example.com',
      );
      assert.equal(await ev('document.querySelector("#preview-form button").textContent'), 'Try again');
      if (name === 'early-access') {
        assert.equal(await ev('document.querySelector("#confirmation").hidden'), true);
        await shot('public-preview-retry');
      }
      failSignup = false;
      await ev('document.querySelector("#preview-form").requestSubmit()');
      await until(() =>
        ev('!document.querySelector("#preview-form button").disabled'),
      );
      assert.match(
        await ev('document.querySelector("#form-status").textContent'),
        /on the list/,
      );
      assert.equal(savedRequests.length, savedBefore + 1);
      assert.deepEqual(savedRequests[savedBefore], {
        email: 'preview@example.com',
        platforms: ['iOS', 'Android'],
        consent: true,
        willingToTest: true,
      });
      assert.equal(await ev('document.querySelector("#email").value'), '');
      if (name === 'early-access') {
        assert.equal(await ev('document.activeElement.textContent'), 'You’re on the list.');
        assert.equal(await ev('document.querySelector("#confirmed-devices").textContent'), 'iPhone and Android');
        assert.equal(await ev('document.querySelector("#confirmed-email").textContent'), 'preview@example.com');
        assert.equal(await ev('document.querySelector("#signup").hidden'), true);
        await shot('public-preview-confirmation');
      }
      assert.deepEqual(await ev('__violations'), [], 'Signup CSP');
    }
    if (name === 'about') {
      assert.equal(await ev('document.querySelector("header a.button").textContent.trim()'), 'Join Mobile Preview');
      assert.equal(await ev('document.querySelector("header a.button").getAttribute("href")'), '/early-access');
      for (const width of [320, 390, 768, 1440]) {
        await call('Emulation.setDeviceMetricsOverride', {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await ev('document.querySelector(".tour input:checked").focus({preventScroll:true})');
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
        assert.equal(await ev('document.activeElement.value'), 'build');
        const tourHeight = await ev('document.querySelector(".tour").offsetHeight');
        for (const step of ['build', 'review', 'plan']) {
          await ev(`document.querySelector('.tour input[value="${step}"]').click()`);
          assert.deepEqual(
            await ev('[...document.querySelectorAll(".tour article")].filter(a => getComputedStyle(a).visibility === "visible").map(a => a.id)'),
            [step],
          );
          assert.equal(await ev('document.querySelector(".tour").scrollWidth <= document.querySelector(".tour").clientWidth'), true, `${step} overflow at ${width}`);
          assert.equal(await ev('document.querySelector(".tour").offsetHeight'), tourHeight);
          if (width === 390 && step !== 'plan') await shot('public-tour-' + step);
        }
        assert.equal(
          await ev(
            'document.querySelector(".product-capture img").getBoundingClientRect().right <= innerWidth',
          ),
          true,
        );
        assert.equal(
          await ev(
            '[...document.images].every(i=>i.complete && i.naturalWidth>0)',
          ),
          true,
        );
      }
    }
    if (name === 'approve') {
      await ev('document.querySelector("#approve").click()');
      await until(() =>
        ev('document.body.textContent.includes("Your account is connected.")'),
      );
      assert.equal(await ev('document.activeElement.tagName'), 'H1');
      assert.equal(await ev('location.hash'), '');
      await shot('public-success-1440');
    }
    if (name === 'error') {
      await ev('window.__fail=false;document.querySelector("#retry").click()');
      await until(() => ev('document.querySelector(".manage .card")'));
    }
    if (name === 'about' || name === 'connected') {
      await ev('document.querySelector("[data-mac-download]").click()');
      assert.equal(
        await ev('document.querySelector("#mac-download-dialog").open'),
        true,
      );
      assert.deepEqual(await ev('__violations'), [], name + ' dialog CSP');
      for (const width of [320, 390, 1440]) {
        await call('Emulation.setDeviceMetricsOverride', {
          width,
          height: 844,
          deviceScaleFactor: 1,
          mobile: false,
        });
        assert.equal(
          await ev(
            'document.querySelector("dialog").getBoundingClientRect().right <= innerWidth',
          ),
          true,
        );
      }
      await shot('public-mac-chooser-' + name);
      await ev('document.querySelector(".download-close").click()');
      await until(() =>
        ev('!document.querySelector("#mac-download-dialog").open'),
      );
    }
    if (name === 'connected') {
      assert.equal(
        await ev(
          '[...new Set([...document.querySelectorAll("#desktop-downloads a")].map(a=>a.href))].length',
        ),
        3,
      );
      await ev(
        'document.querySelectorAll("#setup-guide details").forEach(d=>d.open=true)',
      );
      for (const width of [320, 390, 768]) {
        await call('Emulation.setDeviceMetricsOverride', {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        assert.equal(
          await ev('document.documentElement.scrollWidth <= innerWidth'),
          true,
          'Expanded CLI layout at ' + width,
        );
      }
    }
    console.log(
      `PASS ${name}: font, CSP, dark theme, 320/390/768/1440px layout`,
    );
  }
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  assert.equal(
    await ev(
      'getComputedStyle(document.querySelector(".computer")).animationName',
    ),
    'none',
  );
  await call('Emulation.setScriptExecutionDisabled', { value: true });
  await call('Page.navigate', { url: 'http://localhost:4829/about' });
  await until(() =>
    ev(
      'document.readyState==="complete" && !!document.querySelector("#preview-form")',
    ),
  );
  assert.equal(
    await ev('document.querySelector("#preview-form button").disabled'),
    true,
  );
  assert.equal(
    await ev(
      'getComputedStyle(document.querySelector(".mac-download-fallback")).display !== "none"',
    ),
    true,
  );
  await call('Emulation.setScriptExecutionDisabled', { value: false });
  console.log(
    'PASS signup pending/failure/retry/success, responsive images, no-JS downloads, approval focus, retry, dialogs and reduced motion. Clerk and signup storage are fixtures; database acceptance is checked separately.',
  );
} finally {
  socket?.close();
  child.kill();
  server.closeAllConnections();
  server.close();
  await new Promise((r) => child.once('exit', r));
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 200,
  });
}
