import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IPty } from 'node-pty';
import { signInUrl, spawnLoginPty, stripTerminalCodes, tail } from './loginPty.js';
import { nativeAccountDriver, type LoginIO } from './service.js';

test('the sign-in URL is found inside a terminal hyperlink', () => {
  const url = 'https://claude.ai/oauth/authorize?state=fixture&client_id=abc';
  const raw = `Opening browser…\r\nIf the browser didn't open, visit:\r\n\x1b]8;;${url}\x1b\\${url}\x1b]8;;\x1b\\\r\nPaste code here >`;
  assert.equal(signInUrl(raw, 'claude'), url);
  assert.equal(stripTerminalCodes('\x1b[2K\x1b[1Gdone'), 'done');
  assert.equal(signInUrl('https://auth.openai.com.evil.test/oauth/authorize https://auth.openai.com/settings/secret', 'codex'), undefined);
});

test('native CLI login runs only fixed commands with isolated profiles and sends recognized prompts, never transcripts', async () => {
  const starts: { file: string; args: string[]; env: Record<string, unknown> }[] = [], writes: string[] = [];
  let data!: (text: string) => void, exit!: (event: { exitCode: number }) => void;
  const driver = nativeAccountDriver(undefined, (file, args, options) => {
    starts.push({ file, args, env: options.env as Record<string, unknown> });
    return { onData(fn: typeof data) { data = fn; }, onExit(fn: typeof exit) { exit = fn; }, write(chunk: string) { writes.push(chunk); }, kill() {} } as unknown as IPty;
  }, { binary: () => '/fixture/claude', codexEntrypoint: () => '/fixture/codex.js' });
  for (const provider of ['claude', 'codex'] as const) {
    const patches: unknown[] = [];
    let write: ((value: string) => void) | undefined;
    const mode = provider === 'codex' ? 'cli' : 'signin';
    const io: LoginIO = { mode, onInput: value => { write = value; } };
    const login = driver.login(provider, '/fixture/isolated', patch => patches.push(patch), new AbortController().signal, false, io);
    await new Promise(resolve => setImmediate(resolve));
    if (provider === 'claude') {
      assert.throws(() => write?.('fake-code\r'), /authorization code/);
      data('Paste the authorization code. https://claude.ai/oauth/authorize?state=fixture&client_id=abc\r\nsecret-echo');
      assert.throws(() => write?.('fake\rextra\r'), /authorization code/);
      write?.('fake-code\r');
      assert.deepEqual(writes, ['fake-code\r']);
      assert.deepEqual(starts.at(-1)?.args, ['auth', 'login', '--claudeai']);
      assert.equal(starts.at(-1)?.env.CLAUDE_CONFIG_DIR, '/fixture/isolated');
    } else {
      data('https://example.test/invalid https://auth.openai.com/oauth/authorize?state=fixture&client_id=abc\r\nsecret-echo');
      assert.equal(write, undefined);
      assert.equal(starts.at(-1)?.file, process.execPath);
      assert.deepEqual(starts.at(-1)?.args, ['/fixture/codex.js', 'login']);
      assert.equal(starts.at(-1)?.env.CODEX_HOME, '/fixture/isolated');
    }
    assert.ok(JSON.stringify(patches).includes('oauth/authorize'));
    assert.ok(!JSON.stringify(patches).includes('secret-echo'));
    exit({ exitCode: 0 });
    await login;
  }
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
