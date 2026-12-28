import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { pairedLanLeaseLive } from './pairedLanEnrollment.js';

test('a lease ends at its expiry, or after its remaining time however the wall clock is set', () => {
  const lease = { id: randomUUID(), issuedAt: 1000, expiresAt: 11_000 };
  assert.equal(pairedLanLeaseLive(lease, 2000, 0), true);
  assert.equal(pairedLanLeaseLive(lease, 1000, 8999), true);
  assert.equal(pairedLanLeaseLive(lease, 1000, 9000), false);
  assert.equal(pairedLanLeaseLive(lease, 0, 9000), false);
  assert.equal(pairedLanLeaseLive(lease, 11_000, 0), false);
});

test('a reader whose clock is behind gets no longer than the lease itself', () => {
  const lease = { id: randomUUID(), issuedAt: 10_000, expiresAt: 20_000 };
  assert.equal(pairedLanLeaseLive(lease, 5000, 0), true);
  assert.equal(pairedLanLeaseLive(lease, 5000, 10_000), false);
});
