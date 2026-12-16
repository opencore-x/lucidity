import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireFallbackCleanup } from './fallback-cleanup.mjs';

test('accepts an explicit absence or a list of cleanup tasks', () => {
  for (const value of ['none', 'LUCI-615', 'LUCI-615, LUCI-621']) {
    requireFallbackCleanup(`Summary\r\nFallback cleanup: ${value}\r\nTests passed`);
  }
});

test('rejects missing, ambiguous, commented or incomplete declarations', () => {
  for (const body of [undefined, '', '<!-- Fallback cleanup: none -->',
    'Fallback cleanup: none\nFallback cleanup: LUCI-615',
    ...['', 'TBD', '#615', 'LUCI-0', 'LUCI-123, none', 'LUCI-615,', 'none yet'].map(value => `Fallback cleanup: ${value}`)]) {
    assert.throws(() => requireFallbackCleanup(body), /Fallback cleanup/);
  }
});

test('the dev check reads PR_BODY and prerelease uses the live body file', () => {
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./fallback-cleanup.mjs', import.meta.url)), ...args],
    { env: { ...process.env, PR_BODY: 'Fallback cleanup: none' }, encoding: 'utf8' });
  assert.equal(run().status, 0);
  const template = run(fileURLToPath(new URL('../../.github/pull_request_template.md', import.meta.url)));
  assert.equal(template.status, 1);
  assert.match(template.stderr, /Add one Fallback cleanup line/);
});
