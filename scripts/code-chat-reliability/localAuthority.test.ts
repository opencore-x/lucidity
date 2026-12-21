import assert from 'node:assert/strict';
import test from 'node:test';
import { uuidv7 } from '../../apps/api/test-fixtures/codeReliability.js';
import { CodeRequestSchema, HarnessRequestSchema } from '../../packages/shared/src/index.js';

import { LocalFixtureAuthority, type Grant } from './localAuthority.js';

test('fixture authorization binds the cached grant and checks its expiry on every request', () => {
  let clock = 0;
  const authority = new LocalFixtureAuthority(() => clock, 'repo', 'desktop', 1);
  const grant: Grant = { account: 'account', computer: 'computer', device: 'desktop', protocol: 1, token: 'fixture',
    expiresAt: 10, write: true, workers: new Set([uuidv7()]) };
  authority.provision(grant);
  assert.equal(authority.session(grant, 1), grant);
  for (const wrong of [{ account: 'other' }, { computer: 'other' }, { device: 'other' },
    { token: 'other' }, { protocol: 2 }]) {
    assert.equal(authority.session({ ...grant, ...wrong }, 1), undefined);
  }
  assert.equal(authority.session(grant, 2), undefined);
  clock = 10;
  assert.equal(authority.session(grant, 1), undefined);
  clock = 0;
  authority.revoke(grant.device);
  assert.equal(authority.session(grant, 1), undefined);
});

test('a scoped writer uses the current control revision and a reader cannot gain write access', () => {
  const authority = new LocalFixtureAuthority(() => 0, 'repo', 'desktop', 1);
  const workerId = uuidv7();
  const grant: Grant = { account: 'account', computer: 'computer', device: 'desktop', protocol: 1, token: 'fixture',
    expiresAt: 10, write: true, workers: new Set([workerId]) };
  const code = CodeRequestSchema.parse({ id: uuidv7(), kind: 'code', repoId: 'repo', workerId,
    senderKind: 'human', queue: true, stream: true, prompt: 'Synthetic' });
  const first = authority.revision;
  assert.equal(authority.check(grant, code, first), undefined);
  assert.equal(authority.check(grant, { ...code, workerId: uuidv7() }, first), 'scope_refused');
  assert.equal(authority.check({ ...grant, write: false }, code, first), 'control_refused');
  authority.transfer('other');
  assert.equal(authority.check(grant, code, authority.revision), 'control_refused');
  authority.transfer('desktop');
  const actions = [
    HarnessRequestSchema.parse({ kind: 'permission', id: uuidv7(), targetId: code.id, approvalId: uuidv7(), decision: 'allow' }),
    HarnessRequestSchema.parse({ kind: 'workspace-io', id: uuidv7(), command: { repoId: 'repo', workerId,
      operation: { action: 'terminalWrite', kind: 'shell', generation: 'fixture', data: 'fixture' } } }),
  ];
  for (const action of actions) {
    assert.equal(authority.check(grant, action, first), 'control_refused');
    assert.equal(authority.check(grant, action, authority.revision), undefined);
  }
});
