import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from './config.js';

function withConfig(json: unknown, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'luc-cfg-'));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(json));
  chmodSync(path, 0o600); // silence the loose-permission warning
  try {
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('loadConfig: notesPath is optional and undefined by default', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(loadConfig(path).notesPath, undefined);
  });
});

test('loadConfig: notesPath expands ~ and stays distinct from the memory vaultPath', () => {
  withConfig({ apiKey: 'luc_test', notesPath: '~/Notes' }, (path) => {
    const c = loadConfig(path);
    assert.equal(c.notesPath, join(homedir(), 'Notes'));
    assert.notEqual(c.notesPath, c.vaultPath);
  });
});

test('loadConfig: capabilities default to all-off (opt-in dial)', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.deepEqual(loadConfig(path).capabilities, { tasks: false, memory: false, connected: false });
  });
});

test('loadConfig: capabilities honor explicit true and ignore unknown keys', () => {
  withConfig({ apiKey: 'luc_test', capabilities: { tasks: true, memory: true, bogus: true } }, (path) => {
    assert.deepEqual(loadConfig(path).capabilities, { tasks: true, memory: true, connected: false });
  });
});

test('loadConfig: a non-object capabilities value is rejected', () => {
  withConfig({ apiKey: 'luc_test', capabilities: 'on' }, (path) => {
    assert.throws(() => loadConfig(path), /capabilities/);
  });
});

test('loadConfig: allowInPlace defaults on, and only an explicit false turns it off', () => {
  withConfig({ apiKey: 'luc_test' }, (path) => {
    assert.equal(loadConfig(path).allowInPlace, true, 'absent → in-place coding is offered');
  });
  withConfig({ apiKey: 'luc_test', allowInPlace: false }, (path) => {
    assert.equal(loadConfig(path).allowInPlace, false);
  });
  withConfig({ apiKey: 'luc_test', allowInPlace: 'yes' }, (path) => {
    assert.equal(loadConfig(path).allowInPlace, false, 'a non-boolean is not a yes');
  });
});
