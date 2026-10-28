import test from 'node:test';
import assert from 'node:assert/strict';
import { updateControlUrl, UpdateClientHelloSchema, UpdatePublishSchema } from './updateControl.js';

test('update connection has its own versioned path and never puts credentials in its URL', () => {
  const url = new URL(updateControlUrl('https://api.example.com/old?token=unused', 'phone', 'phone-1'));
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.pathname, '/api/computer-updates');
  assert.deepEqual(Object.fromEntries(url.searchParams), { role: 'phone', device: 'phone-1', protocol: '1' });
  assert.ok(updateControlUrl('http://127.0.0.1:1234', 'supervisor', 'computer').startsWith('ws:'));
  for (const base of ['http://api.example.com', 'ftp://example.com', 'https://user:password@example.com'])
    assert.throws(() => updateControlUrl(base, 'phone', 'phone-1'));
});

test('phone reports cannot carry account/device overrides or installer instructions', () => {
  const frame = { type: 'update_client', protocol: 1, releaseId: 'ios-1.0.0-build1' };
  assert.equal(UpdateClientHelloSchema.safeParse(frame).success, true);
  for (const extra of [{ deviceId: 'other' }, { userId: 'other' }, { url: 'https://example.com' }, { command: 'install' }, { protocol: 2 }])
    assert.equal(UpdateClientHelloSchema.safeParse({ ...frame, ...extra }).success, false);
  assert.equal(UpdatePublishSchema.safeParse(frame).success, false);
});
