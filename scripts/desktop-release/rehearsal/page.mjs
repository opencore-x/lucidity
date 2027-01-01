// Same loopback CDP transport as apps/desktop/scripts/smoke.mjs. Never
// forward browser output, page exceptions, request URLs or screenshots.
import { spawn } from 'node:child_process';
import { readFile, mkdir, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export async function until(check, ms = 45_000) {
  const deadline = Date.now() + ms;
  do {
    const value = await check();
    if (value) return value;
    await pause(300);
  } while (Date.now() < deadline);
  throw Error('Timed out');
}

export function desktopRehearsalEnv(source = process.env) {
  const keys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
    'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
}

// Each page sends one command at a time. Never include a CDP payload in failures.
export async function waitForDevTools(socket, command, timeout = 30_000) {
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const disconnected = () => reject(Error('Browser disconnected'));
      socket.onclose = socket.onerror = disconnected;
      timer = setTimeout(() => reject(Error(command ? 'Browser command timed out' : 'Browser connection timed out')), timeout);
      if (!command) {
        socket.onopen = () => resolve();
        if (socket.readyState === WebSocket.OPEN) resolve();
        else if (socket.readyState !== WebSocket.CONNECTING) disconnected();
        return;
      }
      if (socket.readyState !== WebSocket.OPEN) return disconnected();
      socket.onmessage = ({ data }) => {
        try {
          const message = JSON.parse(data);
          if (message.id !== command.id) return;
          if (message.error || !message.result || message.result.exceptionDetails) reject(Error('Browser operation failed'));
          else resolve(message.result);
        } catch { reject(Error('Invalid browser response')); }
      };
      try { socket.send(JSON.stringify(command)); }
      catch { disconnected(); }
    });
  } finally {
    clearTimeout(timer);
    socket.onopen = socket.onerror = socket.onclose = socket.onmessage = null;
  }
}

export async function page(binary, args, profile, url, cleanup, { reopen = false, forceClose = true } = {}) {
  if (reopen) {
    if (await realpath(profile) !== profile) throw Error('Expected the original disposable profile');
    // The old process has exited. Never connect through its stale port file.
    await rm(join(profile, 'DevToolsActivePort'), { force: true });
  } else await mkdir(profile, { mode: 0o700 });
  const child = spawn(binary, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', ...args], {
    stdio: 'ignore', env: { ...desktopRehearsalEnv(), LUCIDITY_CODE_DATA: profile },
  });
  let failed = false;
  child.once('error', () => { failed = true; });
  cleanup.push(async () => {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      if (!forceClose) throw Error('Native process did not exit gracefully');
      child.kill();
      await until(() => child.exitCode !== null || child.signalCode, 5000);
    }
  });
  const target = await until(async () => {
    if (failed || child.exitCode !== null || child.signalCode) throw Error('Launch failed');
    const port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    const number = Number(port.split('\n')[0]);
    if (!number) return;
    const pages = await fetch('http://127.0.0.1:' + number + '/json/list', {
      redirect: 'error', signal: AbortSignal.timeout(3000),
    }).then(r => r.json()).catch(() => []);
    const address = pages.find(p => p.type === 'page' && p.url === url)?.webSocketDebuggerUrl;
    if (address?.startsWith('ws://127.0.0.1:' + number + '/devtools/page/')) return address;
  });
  const socket = new WebSocket(target);
  cleanup.push(() => socket.close());
  await waitForDevTools(socket);
  let id = 0;
  const send = (method, params) => waitForDevTools(socket, { id: ++id, method, params });
  async function requireCleanExit(message) {
    await until(() => child.exitCode !== null || child.signalCode, 15_000);
    if (child.exitCode !== 0) throw Error(message);
  }
  return {
    navigate: url => send('Page.navigate', { url }),
    insertText: text => send('Input.insertText', { text }),
    async eraseSelection() {
      const key = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown' });
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    },
    async closeWindow() {
      await send('Runtime.evaluate', { expression: 'setTimeout(() => window.close(), 50)' });
      await requireCleanExit('Desktop did not close cleanly');
    },
    async closeBrowser() {
      // The websocket can close with the browser before a reply is delivered.
      socket.send(JSON.stringify({ id: ++id, method: 'Browser.close', params: {} }));
      await requireCleanExit('Browser did not close cleanly');
    },
    async evaluate(fn, ...args) {
      const expression = '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')';
      const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      return result.value;
    },
  };
}
