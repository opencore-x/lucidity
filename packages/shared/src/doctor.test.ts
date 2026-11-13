import test from 'node:test';
import assert from 'node:assert/strict';
import { DoctorRequestSchema } from './doctor.js';
import { UpdatePhoneStateSchema, UpdateConnectionReadySchema, updateControlUrl } from './updateControl.js';

test('Doctor exposes only an allowlisted capability and never trusts client identity or install inputs', () => {
  const request = { type: 'doctor_ensure', protocol: 1, id: '01900000-0000-7000-8000-000000000001', computerId: 'computer', capability: 'shell-commands' };
  assert.equal(DoctorRequestSchema.safeParse(request).success, true);
  for (const extra of [{ url: 'https://untrusted' }, { version: '9.0.0' }, { command: 'install' }, { accountId: 'other' },
    { deviceId: 'other' }, { capability: 'arbitrary-shell' }])
    assert.equal(DoctorRequestSchema.safeParse({ ...request, ...extra }).success, false);
});

test('Doctor opt-in preserves legacy update frames and URLs', () => {
  assert.equal(new URL(updateControlUrl('https://example.com', 'phone', 'device')).searchParams.has('doctor'), false);
  assert.equal(new URL(updateControlUrl('https://example.com', 'phone', 'device', true)).searchParams.get('doctor'), '1');
  assert.equal(UpdateConnectionReadySchema.safeParse({ type: 'update_connected', protocol: 1 }).success, true);
  assert.equal(UpdatePhoneStateSchema.safeParse({ type: 'update_state', protocol: 1, connected: false, computerId: null, status: null, device: null }).success, true);
});
