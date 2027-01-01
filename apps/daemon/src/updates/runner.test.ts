import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { UpdateBootstrapSchema } from './runner.js';

const pair = generateKeyPairSync('ed25519');
const config = {
  schema: 1, directory: join(tmpdir(), 'lucidity-update-config'), npmCli: join(tmpdir(), 'npm-cli.js'),
  channel: 'stable', feedUrl: 'https://updates.example.com/stable.json',
  keys: { release: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() },
  release: { version: '0.9.5', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.5.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'],
    nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 },
};

test('bootstrap pins its release, keys, paths and channel with a bounded polling interval', () => {
  const parsed = UpdateBootstrapSchema.parse(config);
  assert.equal(parsed.pollSeconds, 3600);
  assert.equal(UpdateBootstrapSchema.parse({ ...config, pollSeconds: 300 }).pollSeconds, 300);
  assert.deepEqual(parsed.release, config.release);
  for (const override of [{ pollSeconds: 0 }, { pollSeconds: 86401 }, { directory: './relative' },
    { npmCli: 'npm' }, { directory: '/tmp/invalid\0' }, { channel: 'unknown' }, { extra: 'unrecognized' },
    { feedUrl: 'https://updates.example.com/?token=secret' }])
    assert.equal(UpdateBootstrapSchema.safeParse({ ...config, ...override }).success, false);
});

test('bootstrap accepts public Ed25519 keys only, never release signing secrets', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const keys of [{}, { key: 'invalid' },
    { key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
    { key: rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString() }])
    assert.equal(UpdateBootstrapSchema.safeParse({ ...config, keys }).success, false);
});

test('bootstrap cannot redirect its initial artifact or omit managed release metadata', () => {
  for (const override of [{ archiveUrl: 'https://example.com/runtime.tgz' }, { stateEpoch: undefined },
    { version: '../../runtime' }, { integrity: 'sha512-incorrect' }])
    assert.equal(UpdateBootstrapSchema.safeParse({ ...config, release: { ...config.release, ...override } }).success, false);
});
