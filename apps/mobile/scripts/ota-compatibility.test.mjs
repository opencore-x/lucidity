import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureOtaCompatibility, requireCompatibleBuild } from './ota-compatibility.mjs';

const fingerprint = 'a'.repeat(40);
const update = { platform: 'ios', profile: 'testflight', env: {} };
const build = { id: 'build', status: 'FINISHED', platform: 'IOS', distribution: 'STORE', buildProfile: 'testflight', fingerprint: { hash: fingerprint }, runtime: { version: '13-icloud-live-activity' } };
test('OTA requires a finished native store build matching the exact platform, profile and fingerprint', () => {
  assert.equal(requireCompatibleBuild([build], fingerprint, update), build);
  for (const changed of [{ status: 'ERRORED' }, { platform: 'ANDROID' }, { buildProfile: 'production' }, { distribution: 'INTERNAL' }, { isForIosSimulator: true }, { fingerprint: { hash: 'b'.repeat(40) } }, { runtime: null }]) {
    assert.throws(() => requireCompatibleBuild([{ ...build, ...changed }], fingerprint, update), /compatible binary/);
  }
});
test('native fingerprint generation and build lookup use the release profile', () => {
  const calls = [];
  ensureOtaCompatibility([update], (_, args) => {
    calls.push(args);
    return JSON.stringify(args.includes('fingerprint:generate') ? { hash: fingerprint } : [build]);
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((args) => args.includes('testflight') && args.includes('ios')));
  assert.ok(calls[1].includes(fingerprint));
});
