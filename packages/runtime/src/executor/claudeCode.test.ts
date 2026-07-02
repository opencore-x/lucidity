import test from 'node:test';
import assert from 'node:assert/strict';
import { stripUnsafeEnv } from './claudeCode.js';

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
