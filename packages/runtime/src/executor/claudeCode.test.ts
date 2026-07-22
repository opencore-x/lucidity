import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ClaudeCodeExecutor,
  stripUnsafeEnv,
  buildStdinPayload,
  parseResultObject,
} from './claudeCode.js';
import type { ExecutorRunInput } from './types.js';

const IMG = { mediaType: 'image/png', dataBase64: 'AAAA' };

/** The arg builders are private; access them for unit testing without spawning. */
type ArgBuilder = {
  buildStreamArgs(i: ExecutorRunInput): string[];
  buildArgs(i: ExecutorRunInput): string[];
};
const builder = (): ArgBuilder =>
  new ClaudeCodeExecutor({ defaultModel: 'opus' }) as unknown as ArgBuilder;
const builderWithEffort = (): ArgBuilder =>
  new ClaudeCodeExecutor({
    defaultModel: 'opus',
    defaultEffort: 'high',
  }) as unknown as ArgBuilder;
const MCP = { configPath: '/tmp/mcp.json', allowedTools: ['mcp__lucidity__*'] };
const DENY = ['Bash', 'Write', 'Edit', 'NotebookEdit'];

test('stripUnsafeEnv removes exec-hijack keys and prefixes, keeps the rest', () => {
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    HOME: '/home/me',
    NODE_OPTIONS: '--require /evil.js',
    GIT_SSH_COMMAND: 'ssh -o ProxyCommand=evil',
    LD_PRELOAD: '/evil.so',
    DYLD_INSERT_LIBRARIES: '/evil.dylib',
    BASH_FUNC_foo: '() { evil; }',
    GIT_CONFIG_GLOBAL: '/tmp/evil',
    NPM_CONFIG_REGISTRY: 'http://evil',
    PYTHONPATH: '/evil',
    SAFE_VAR: 'ok',
  };
  const out = stripUnsafeEnv(env);
  for (const key of [
    'NODE_OPTIONS',
    'GIT_SSH_COMMAND',
    'LD_PRELOAD',
    'DYLD_INSERT_LIBRARIES',
    'BASH_FUNC_foo',
    'GIT_CONFIG_GLOBAL',
    'NPM_CONFIG_REGISTRY',
    'PYTHONPATH',
  ]) {
    assert.equal(out[key], undefined, `${key} should be stripped`);
  }
  assert.equal(out.PATH, '/usr/bin');
  assert.equal(out.HOME, '/home/me');
  assert.equal(out.SAFE_VAR, 'ok');
});

test('stripUnsafeEnv does not mutate its input', () => {
  const env: NodeJS.ProcessEnv = { NODE_OPTIONS: 'x', KEEP: 'y' };
  const out = stripUnsafeEnv(env);
  assert.equal(env.NODE_OPTIONS, 'x');
  assert.equal(out.NODE_OPTIONS, undefined);
  assert.equal(out.KEEP, 'y');
});

test('buildStreamArgs: MCP run wires --mcp-config + allowlist AND keeps the file/shell deny-list (GitHub #98)', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'hi',
    systemPrompt: 'S',
    mcp: MCP,
  });
  const i = args.indexOf('--mcp-config');
  assert.ok(
    i >= 0 && args[i + 1] === '/tmp/mcp.json',
    'emits --mcp-config <path>',
  );
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(
    args.includes('mcp__lucidity__*'),
    'mcp allowlist reaches --allowedTools',
  );
  for (const t of DENY) assert.ok(args.includes(t), `${t} still denied`);
  assert.equal(
    args[args.length - 1],
    'NotebookEdit',
    '--disallowedTools stays last (variadic)',
  );
});

test('buildStreamArgs: MCP config also applies to resumed turns (outside the resume branch)', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'hi',
    resume: 'sess-1',
    mcp: MCP,
  });
  assert.ok(args.includes('--resume'));
  assert.ok(
    args.includes('--mcp-config'),
    'resumed turns still receive the MCP config',
  );
});

test('buildStreamArgs: plain conversational run denies file/shell AND interactive tools', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'hi',
    systemPrompt: 'S',
  });
  assert.ok(!args.includes('--mcp-config'));
  assert.ok(args.includes('--disallowedTools'));
  assert.ok(args.includes('Bash'), 'file/shell denied on conversational runs');
  assert.ok(args.includes('AskUserQuestion'), 'interactive tools denied too');
});

test('buildStreamArgs: coding run denies interactive tools but keeps file/shell', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'hi',
    permissionMode: 'auto',
  });
  assert.ok(args.includes('--disallowedTools'));
  assert.ok(args.includes('AskUserQuestion'), 'interactive tools can never work headless');
  assert.ok(!args.includes('Bash'), 'coding keeps Bash — file/shell stay available');
  assert.ok(args.includes('--permission-mode'));
});

test('buildArgs (buffered): MCP run wires --mcp-config and keeps the deny-list', () => {
  const args = builder().buildArgs({
    userPrompt: 'hi',
    systemPrompt: 'S',
    mcp: MCP,
  });
  assert.ok(args.includes('--mcp-config'));
  assert.ok(args.includes('--strict-mcp-config'));
  for (const t of DENY) assert.ok(args.includes(t));
  assert.equal(args[args.length - 1], 'NotebookEdit');
});

test('buildStreamArgs: a per-run effort emits --effort and reaches resumed turns (outside the resume branch)', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'hi',
    effort: 'xhigh',
    resume: 'sess-1',
  });
  const i = args.indexOf('--effort');
  assert.ok(
    i >= 0 && args[i + 1] === 'xhigh',
    'emits --effort <level> even when resuming',
  );
});

test('buildStreamArgs: falls back to the executor defaultEffort when the run omits one', () => {
  const args = builderWithEffort().buildStreamArgs({ userPrompt: 'hi' });
  const i = args.indexOf('--effort');
  assert.ok(
    i >= 0 && args[i + 1] === 'high',
    'defaultEffort applies when no per-run effort',
  );
});

test('buildStreamArgs: no effort configured emits no --effort (CLI keeps its own default)', () => {
  const args = builder().buildStreamArgs({ userPrompt: 'hi' });
  assert.ok(!args.includes('--effort'));
});

test('buildArgs (buffered): effort emits --effort', () => {
  const args = builder().buildArgs({ userPrompt: 'hi', effort: 'max' });
  const i = args.indexOf('--effort');
  assert.ok(i >= 0 && args[i + 1] === 'max');
});

test('setDefaults: swaps the default model + effort applied to future runs (Daemon Settings live-apply)', () => {
  const ex = new ClaudeCodeExecutor({
    defaultModel: 'opus',
    defaultEffort: 'high',
  });
  const b = ex as unknown as ArgBuilder;
  (
    ex as unknown as {
      setDefaults(d: { model?: string; effort?: string }): void;
    }
  ).setDefaults({
    model: 'haiku',
    effort: 'max',
  });
  const args = b.buildStreamArgs({ userPrompt: 'hi' });
  const mi = args.indexOf('--model');
  const ei = args.indexOf('--effort');
  assert.ok(mi >= 0 && args[mi + 1] === 'haiku', 'new default model applies');
  assert.ok(ei >= 0 && args[ei + 1] === 'max', 'new default effort applies');
});

test('setDefaults: an absent key leaves that default unchanged', () => {
  const ex = new ClaudeCodeExecutor({
    defaultModel: 'opus',
    defaultEffort: 'high',
  });
  const b = ex as unknown as ArgBuilder;
  (ex as unknown as { setDefaults(d: { effort?: string }): void }).setDefaults({
    effort: 'low',
  });
  const args = b.buildStreamArgs({ userPrompt: 'hi' });
  const mi = args.indexOf('--model');
  assert.ok(mi >= 0 && args[mi + 1] === 'opus', 'model default untouched');
  assert.equal(args[args.indexOf('--effort') + 1], 'low');
});

test('buildStreamArgs: image run switches stdin to --input-format stream-json', () => {
  const args = builder().buildStreamArgs({
    userPrompt: 'what is this?',
    images: [IMG],
  });
  const i = args.indexOf('--input-format');
  assert.ok(
    i >= 0 && args[i + 1] === 'stream-json',
    'emits --input-format stream-json',
  );
});

test('buildStreamArgs: text-only run keeps the default (no --input-format)', () => {
  const args = builder().buildStreamArgs({ userPrompt: 'hi' });
  assert.ok(
    !args.includes('--input-format'),
    'plain prompt stays on text stdin',
  );
});

test('buildArgs (buffered): image run uses stream-json in AND out (json output cannot carry it)', () => {
  const args = builder().buildArgs({ userPrompt: 'hi', images: [IMG] });
  const inIdx = args.indexOf('--input-format');
  assert.ok(inIdx >= 0 && args[inIdx + 1] === 'stream-json');
  const outIdx = args.indexOf('--output-format');
  assert.ok(
    outIdx >= 0 && args[outIdx + 1] === 'stream-json',
    'stream-json input forces stream-json output',
  );
  assert.ok(args.includes('--verbose'));
});

test('buildStdinPayload: text-only run sends the raw prompt (cheap path)', () => {
  assert.equal(buildStdinPayload({ userPrompt: 'just text' }), 'just text');
});

test('buildStdinPayload: image run sends a stream-json user message, images before text', () => {
  const payload = buildStdinPayload({ userPrompt: 'colors?', images: [IMG] });
  assert.ok(payload.endsWith('\n'), 'NDJSON line is newline-terminated');
  const msg = JSON.parse(payload.trim());
  assert.equal(msg.type, 'user');
  assert.equal(msg.message.role, 'user');
  const content = msg.message.content;
  assert.equal(content[0].type, 'image', 'image block comes first');
  assert.deepEqual(content[0].source, {
    type: 'base64',
    media_type: 'image/png',
    data: 'AAAA',
  });
  assert.equal(content[1].type, 'text');
  assert.equal(content[1].text, 'colors?');
});

test('parseResultObject: reads --output-format json (single object)', () => {
  const out = parseResultObject(
    '{"result":"hello","session_id":"s1","total_cost_usd":0.01}',
  );
  assert.equal(out?.result, 'hello');
  assert.equal(out?.session_id, 's1');
});

test('parseResultObject: reads the terminal result line out of stream-json NDJSON', () => {
  const ndjson = [
    '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"text":"hel"}}}',
    '{"type":"result","result":"hello","session_id":"s2","is_error":false}',
  ].join('\n');
  const out = parseResultObject(ndjson);
  assert.equal(out?.result, 'hello');
  assert.equal(out?.session_id, 's2');
});
