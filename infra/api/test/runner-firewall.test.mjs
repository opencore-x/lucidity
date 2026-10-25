import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sshRule, runnerFirewall } from '../runner-firewall.mjs';

function fixture(t, { existing = false, lostResponse = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'runner-firewall-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const calls = [];
  const rule = sshRule('192.0.2.1');
  const operator = sshRule('192.0.2.99');
  let rules = existing ? [operator, rule] : [operator];
  const options = { token: 'test-token', firewallId: '00000000-0000-0000-0000-000000000000', stateFile: join(folder, 'state.json'),
    fetchImpl: async (url, init) => {
      if (url === 'https://api.ipify.org') return new Response('192.0.2.1');
      assert.equal(init.headers.Authorization, 'Bearer test-token');
      calls.push(init);
      if (init.method === 'GET') return Response.json({ firewall: { inbound_rules: rules } });
      assert.deepEqual(JSON.parse(init.body), { inbound_rules: [rule] });
      if (init.method === 'POST') {
        rules.push(rule);
        if (lostResponse) throw new Error('response lost');
      } else if (init.method === 'DELETE') rules = rules.filter(r => r !== rule);
      return new Response(null, { status: 204 });
    } };
  return { options, calls, rules: () => rules, operator };
}

test('temporary SSH access adds and removes only the runner /32', async t => {
  const f = fixture(t);
  await runnerFirewall('open', f.options);
  await runnerFirewall('close', f.options);
  assert.deepEqual(f.calls.map(c => c.method), ['GET', 'POST', 'GET', 'DELETE']);
  assert.deepEqual(f.rules(), [f.operator]);
  assert.equal(existsSync(f.options.stateFile), false);
  await runnerFirewall('close', f.options); // Cleanup is safe after an earlier cleanup.
});

test('pre-existing SSH access is preserved', async t => {
  const f = fixture(t, { existing: true });
  await runnerFirewall('open', f.options);
  await runnerFirewall('close', f.options);
  assert.deepEqual(f.calls.map(c => c.method), ['GET']);
  assert.equal(f.rules().length, 2);
});

test('a lost add response still leaves enough state for cleanup', async t => {
  const f = fixture(t, { lostResponse: true });
  await assert.rejects(runnerFirewall('open', f.options), /response lost/);
  await runnerFirewall('close', f.options);
  assert.deepEqual(f.rules(), [f.operator]);
});

test('cleanup retains its receipt when deletion fails', async t => {
  const f = fixture(t);
  await runnerFirewall('open', f.options);
  const original = f.options.fetchImpl;
  f.options.fetchImpl = (url, init) => init.method === 'DELETE' ? new Response(null, { status: 503 }) : original(url, init);
  await assert.rejects(runnerFirewall('close', f.options), /503/);
  assert.ok(existsSync(f.options.stateFile));
  f.options.fetchImpl = original;
  await runnerFirewall('close', f.options);
  assert.deepEqual(f.rules(), [f.operator]);
});

test('invalid addresses cannot widen the SSH rule', () => {
  for (const ip of ['0.0.0.0/0', '192.0.2.0/24', 'not-an-address', '::']) assert.throws(() => sshRule(ip));
});
