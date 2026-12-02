import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
const root = process.cwd(),
  output = path.join(root, '.context/website-design');
await mkdir(output, { recursive: true });
const server = createServer(async (req, res) => {
  try {
    const file = path.resolve(
      root,
      '.' + decodeURIComponent(new URL(req.url, 'http://local').pathname),
    );
    if (!file.startsWith(root + '/')) {
      res.writeHead(403).end();
      return;
    }
    const data = await readFile(file);
    res.setHeader(
      'Content-Type',
      {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.svg': 'image/svg+xml',
        '.woff2': 'font/woff2',
      }[path.extname(file)] || 'application/octet-stream',
    );
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(4828, '127.0.0.1', r));
const profile = await mkdtemp(path.join(output, 'chrome-'));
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
  const shot = async (name, full = false) => {
    const m = await call('Page.getLayoutMetrics');
    const clip = full
      ? {
          x: 0,
          y: 0,
          width: m.cssContentSize.width,
          height: m.cssContentSize.height,
          scale: 1,
        }
      : undefined;
    await writeFile(
      path.join(output, name + '.png'),
      Buffer.from(
        (
          await call('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: full,
            ...(clip ? { clip } : {}),
          })
        ).data,
        'base64',
      ),
    );
  };
  const url =
    'http://127.0.0.1:4828/' +
    (process.argv.includes('--standalone')
      ? '.context/website-design/lucidity-design.html'
      : '.claude/design/lucidity-build/index.html');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url });
  await until(() => ev('document.readyState === "complete"'));
  await ev('document.fonts.ready');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(await ev('document.fonts.check("16px Geist")'), true);
  assert.equal(
    await ev('[...document.images].every(i=>i.complete&&i.naturalWidth>0)'),
    true,
  );
  await shot('desktop');
  await shot('desktop-full', true);
  for (const width of [320, 390, 768, 1440]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.equal(
      await ev('document.documentElement.scrollWidth <= innerWidth'),
      true,
      `Overflow at ${width}`,
    );
    assert.equal(
      await ev(
        'document.querySelector(".product-capture").scrollWidth <= document.querySelector(".product-capture").clientWidth',
      ),
      true,
      `Clipped image at ${width}`,
    );
    if (width === 390) {
      await call('Emulation.setDeviceMetricsOverride', {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await shot('mobile');
      await shot('mobile-full', true);
    }
  }
  await ev(
    `document.querySelector('#email').value='preview@example.test';document.querySelector('#preview-form').requestSubmit()`,
  );
  assert.match(
    await ev(`document.querySelector('#form-status').textContent`),
    /Choose at least/,
  );
  await ev(
    `document.querySelector('input[value="iOS"]').click();document.querySelector('input[value="Android"]').click();document.querySelector('#preview-form').requestSubmit()`,
  );
  assert.match(
    await ev(`document.querySelector('#form-status').textContent`),
    /No email was saved/,
  );
  assert.match(
    await ev(`document.querySelector('#form-status').textContent`),
    /iOS, Android/,
  );
  const downloads = await ev(
    `[...new Set([...document.querySelectorAll('a[href*="/releases/download/"]')].map(a=>a.href))]`,
  );
  assert.equal(downloads.length, 3);
  assert.equal(downloads.filter((url) => url.endsWith('.dmg')).length, 2);
  for (const index of [0, 1]) {
    await ev(
      `document.querySelectorAll('[data-mac-download]')[${index}].focus();document.querySelectorAll('[data-mac-download]')[${index}].click()`,
    );
    assert.equal(
      await ev(`document.querySelector('#mac-download-dialog').open`),
      true,
    );
    assert.equal(
      await ev(`document.activeElement.className`),
      'download-close',
    );
    // Native dialog traps keyboard focus.
    for (let i = 0; i < 5; i++) {
      await call('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Tab',
        code: 'Tab',
        windowsVirtualKeyCode: 9,
      });
      await call('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Tab',
        code: 'Tab',
        windowsVirtualKeyCode: 9,
      });
      assert.equal(
        await ev(
          `document.querySelector('#mac-download-dialog').contains(document.activeElement) || document.activeElement === document.body`,
        ),
        true,
      );
    }
    await call('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await call('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await until(() =>
      ev(`!document.querySelector('#mac-download-dialog').open`),
    );
    assert.equal(
      await ev(
        `document.activeElement===document.querySelectorAll('[data-mac-download]')[${index}]`,
      ),
      true,
    );
  }
  for (const width of [320, 390, 768, 1440]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await ev(`document.querySelector('[data-mac-download]').click()`);
    assert.equal(
      await ev(
        `(()=>{const d=document.querySelector('#mac-download-dialog'),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&d.scrollWidth<=d.clientWidth;})()`,
      ),
      true,
      'Modal width ' + width,
    );
    if ([390, 1440].includes(width)) await shot('mac-chooser-' + width);
    await ev(`document.querySelector('.download-close').click()`);
    await until(() =>
      ev(`!document.querySelector('#mac-download-dialog').open`),
    );
  }
  await ev(`document.querySelector('[data-mac-download]').click()`);
  for (const type of ['mousePressed', 'mouseReleased'])
    await call('Input.dispatchMouseEvent', {
      type,
      button: 'left',
      clickCount: 1,
      x: 5,
      y: 5,
    });
  await until(() => ev(`!document.querySelector('#mac-download-dialog').open`));
  await until(() =>
    ev(`!document.documentElement.classList.contains('download-dialog-open')`),
  );
  console.log(
    'PASS: both Mac triggers, exact installers, dialog focus trap/restoration, Escape, close button, backdrop dismissal and responsive dialog.',
  );

  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  assert.equal(
    await ev(
      `getComputedStyle(document.querySelector('.line>span')).animationName`,
    ),
    'none',
  );
  await ev(`document.querySelector('#email').value='invalid'`);
  assert.equal(
    await ev(`document.querySelector('#email').checkValidity()`),
    false,
  );
  await ev(`document.querySelector('.skip').focus()`);
  assert.equal(await ev(`document.activeElement.className`), 'skip');
  console.log(
    'PASS: fonts, images, 320/390/768/1440px overflow, platform selection, honest preview response, invalid email, three live installer destinations, reduced motion, skip link.',
  );
  await call('Emulation.setScriptExecutionDisabled', { value: true });
  await call('Page.navigate', { url });
  await until(() => ev('document.readyState === "complete"'));
  assert.equal(
    await ev(
      `document.querySelector('#preview-form button[type="submit"]').disabled`,
    ),
    true,
  );
  assert.equal(
    await ev(`document.querySelector('[data-mac-download]').hidden`),
    true,
  );
  assert.equal(
    await ev(`document.querySelector('.mac-download-fallback').hidden`),
    false,
  );
  console.log(
    'PASS: no-JavaScript signup is disabled to prevent native form submission.',
  );
  await call('Emulation.setScriptExecutionDisabled', { value: false });
} finally {
  socket?.close();
  child.kill();
  server.close();
  await new Promise((r) => child.once('exit', r));
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 200,
  });
}
