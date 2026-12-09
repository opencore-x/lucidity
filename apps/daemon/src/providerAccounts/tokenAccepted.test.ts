import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeTokenAccepted } from './service.js';

function fakeClaude(json: string) {
  const path = join(mkdtempSync(join(tmpdir(), 'fake-claude-')), 'claude');
  writeFileSync(path, `#!/bin/sh\necho '${json}'\n`); chmodSync(path, 0o755);
  return path;
}

test('a token Claude answers with is accepted', async () => {
  assert.equal(await claudeTokenAccepted(fakeClaude('{"is_error":false,"result":"ok"}'), 'sk-ant-oat01-' + 'a'.repeat(40)), true);
});

test('a 401 means the token is rejected', async () => {
  assert.equal(await claudeTokenAccepted(fakeClaude('{"is_error":true,"api_error_status":401}'), 'sk-ant-oat01-' + 'b'.repeat(40)), false);
});

test('any other failure is reported instead of guessed', async () => {
  await assert.rejects(claudeTokenAccepted(fakeClaude('{"is_error":true,"api_error_status":529}'), 'sk-ant-oat01-' + 'c'.repeat(40)), /could not be reached/);
});
