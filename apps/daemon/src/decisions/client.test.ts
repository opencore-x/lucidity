import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalDecisionClient } from './client.js';

test('disabled decisions do not access credentials', async () => {
  const result = await createLocalDecisionClient({
    enabled: false,
    env: {},
    platform: 'darwin',
    readKeychain: async () => {
      throw new Error('must not read');
    },
  });
  assert.deepEqual(result, { ready: false, reason: 'disabled' });
});

test('explicit environment key wins without Keychain access or environment mutation', async () => {
  const env = Object.freeze({ AI_GATEWAY_API_KEY: 'test-environment-key' });
  let keychainReads = 0;
  const result = await createLocalDecisionClient({
    enabled: true,
    env,
    platform: 'darwin',
    readKeychain: async () => {
      keychainReads++;
      return 'another-key';
    },
  });
  assert.ok(result.ready);
  assert.equal(result.credentialSource, 'environment');
  assert.equal(keychainReads, 0);
  assert.ok(!JSON.stringify(result).includes('test-environment-key'));
});

test('macOS resolves the stored key only on opt-in; missing/denied keys stay unavailable', async () => {
  const result = await createLocalDecisionClient({
    enabled: true,
    env: {},
    platform: 'darwin',
    readKeychain: async () => 'test-stored-key',
  });
  assert.ok(result.ready);
  assert.equal(result.credentialSource, 'keychain');
  assert.ok(!JSON.stringify(result).includes('test-stored-key'));
  const denied = await createLocalDecisionClient({
    enabled: true,
    env: {},
    platform: 'darwin',
    readKeychain: async () => {
      throw new Error('test-stored-key');
    },
  });
  assert.deepEqual(denied, { ready: false, reason: 'missing_credential' });
  const linux = await createLocalDecisionClient({
    enabled: true,
    env: {},
    platform: 'linux',
    readKeychain: async () => {
      throw new Error('must not read');
    },
  });
  assert.deepEqual(linux, { ready: false, reason: 'missing_credential' });
});
