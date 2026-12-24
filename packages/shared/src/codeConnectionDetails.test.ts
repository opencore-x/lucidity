import assert from 'node:assert/strict';
import test from 'node:test';
import { codeConnectionDetails, type CodeConnectionInput } from './codeConnectionDetails.js';
import type { ComputerPresence } from './computer.js';

const presence: ComputerPresence = {
  type: 'presence', daemonConnected: true, readOnly: false,
  runtime: { protocol: 1, features: ['code'], permissions: ['coding'],
    defaults: { code: 'claude', chat: 'claude' },
    providers: { claude: { auth: 'authenticated', allowance: 'available' }, codex: { auth: 'unknown', allowance: 'unknown' } } },
};

const values = (input: CodeConnectionInput) => codeConnectionDetails(input, 100).map(row => row.value);
const local = { route: 'same-host', state: 'verified', verifiedUntil: 101 } as const;

test('relay, same-host and LAN each describe reachability without claiming sync or authority', () => {
  assert.deepEqual(values({ identity: 'current', relay: 'connected', presence, provider: 'claude', sending: 'allowed' }),
    ['Connected through relay', 'Relay connected · sync unverified', 'Ready', 'Available']);
  for (const [route, label] of [['same-host', 'Verified on this computer'], ['lan', 'Verified on local network']] as const) {
    assert.deepEqual(values({ identity: 'current', relay: 'disconnected', presence, provider: 'claude',
      direct: [{ ...local, route }], sending: 'allowed' }),
    [label, 'Relay disconnected', 'Last check is stale', 'Send access unconfirmed']);
  }
});

test('missing, stale, revoked and observer evidence stays distinct', () => {
  assert.equal(values({ identity: 'current', relay: 'connected', presence, presenceFresh: false })[0], 'Reachability unknown');
  assert.equal(values({ identity: 'current', relay: 'connected', presence, provider: 'codex' })[2], 'Readiness unknown');
  assert.equal(values({ identity: 'current', relay: 'connected', presence: { ...presence, readOnly: true }, sending: 'allowed' })[3],
    'Another device has control');
  assert.equal(values({ identity: 'current', relay: 'disconnected', direct: [{ ...local, verifiedUntil: 100 }] })[0], 'Last local check is stale');
  assert.equal(values({ identity: 'current', relay: 'disconnected', direct: [{ route: 'lan', state: 'denied' }] })[0],
    'Local access could not be verified');
  assert.deepEqual(values({ identity: 'revoked', relay: 'disconnected', presence, provider: 'claude', direct: [local], sending: 'allowed' }),
    ['Access needs verification', 'Relay disconnected', 'Readiness unknown', 'Access needs verification']);
  assert.deepEqual(values({ identity: 'unknown', relay: 'unknown', presence, provider: 'claude', direct: [local], sending: 'allowed' }),
    ['Reachability unknown', 'Sync unverified', 'Readiness unknown', 'Send access unconfirmed']);
});
