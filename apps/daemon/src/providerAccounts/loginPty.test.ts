import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IPty } from 'node-pty';
import { firstUrl, spawnLoginPty, stripTerminalCodes, tail } from './loginPty.js';

test('the sign-in URL is found inside a terminal hyperlink', () => {
  const url = 'https://claude.ai/oauth/authorize?code=true&client_id=abc';
  const raw = `Opening browser…\r\nIf the browser didn't open, visit:\r\n\x1b]8;;${url}\x1b\\${url}\x1b]8;;\x1b\\\r\nPaste code here >`;
  assert.equal(firstUrl(raw), url);
  assert.equal(stripTerminalCodes('\x1b[2K\x1b[1Gdone'), 'done');
  assert.equal(firstUrl('no link here'), undefined);
});

test('output is trimmed from the front so the newest lines survive', () => {
  assert.equal(tail('abcdef', 3), 'def');
  assert.equal(tail('abc', 3), 'abc');
});

test('a wide pty is started with the given command, input is forwarded and exit resolves', async () => {
  const seen: { file: string; args: string[]; cols?: number; cwd?: string }[] = [], written: string[] = [];
  let data!: (text: string) => void, exit!: (event: { exitCode: number }) => void;
  const fake = {
    onData: (fn: (text: string) => void) => { data = fn; return { dispose() {} }; },
    onExit: (fn: (event: { exitCode: number }) => void) => { exit = fn; return { dispose() {} }; },
    write: (text: string) => { written.push(text); },
    kill: () => {},
  } as unknown as IPty;
  const chunks: string[] = [];
  const pty = await spawnLoginPty('claude', ['auth', 'login'], {
    env: { PATH: '/bin', EMPTY: undefined }, cwd: '/tmp',
    spawn: (file, args, options) => { seen.push({ file, args, cols: options.cols, cwd: options.cwd }); return fake; },
  }, chunk => chunks.push(chunk));
  data('hello'); pty.write('code\r'); exit({ exitCode: 0 });
  assert.deepEqual(seen, [{ file: 'claude', args: ['auth', 'login'], cols: 500, cwd: '/tmp' }]);
  assert.deepEqual(chunks, ['hello']);
  assert.deepEqual(written, ['code\r']);
  assert.equal(await pty.exited, 0);
});
