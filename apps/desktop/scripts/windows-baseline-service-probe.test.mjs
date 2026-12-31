import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { baselinePreload } from './windows-baseline-service-probe.mjs';

test('the probe preload blocks native task launch and permits only the public catalog read', () => {
  const stub = `globalThis.fetch = async () => new Response('catalog-fixture');`;
  const program = `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    assert.throws(() => execFileSync('C:/fixture-nonexistent/schtasks.exe', ['/Run']),
      /Baseline probe stopped before the Windows task launch/);
    const feed = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';
    const options = { credentials: 'omit', redirect: 'error' };
    assert.equal(await (await fetch(feed, options)).text(), 'catalog-fixture');
    for (const [url, request] of [[feed, { ...options, method: 'POST' }],
      [feed, { ...options, headers: { Authorization: 'fixture' } }],
      ['https://api.lucidity.my/api/users/me', options]]) {
      assert.throws(() => fetch(url, request), /Baseline probe blocked an unexpected network request/);
    }`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`,
    '--import', baselinePreload(), '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0, result.stderr);
});
