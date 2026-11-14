import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { WorkAdmission } from './admission.js';
import { DevelopmentAdmission } from './developmentAdmission.js';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test('refresh pauses new work, drains admitted work and requires owner plus readiness to resume', () => {
  const gate = new WorkAdmission(); gate.resume(); const finish = gate.enter();
  const control = new DevelopmentAdmission(gate), nonce = randomUUID();
  try {
    assert.equal(control.command({ action: 'acquire', nonce }).active, 1);
    assert.throws(() => gate.enter(), /paused/); finish();
    assert.equal(control.command({ action: 'status', nonce }).active, 0);
    assert.throws(() => control.command({ action: 'acquire', nonce: randomUUID() }), /Another/);
    assert.throws(() => control.command({ action: 'release', nonce }), /readiness/);
    control.initialize(); control.relayChanged(true); control.command({ action: 'release', nonce });
    assert.equal(gate.accepting, true);
  } finally { control.dispose(); }
});
test('lost refresher releases an old daemon but never admits work on an unverified candidate', async () => {
  const gate = new WorkAdmission(); gate.resume(); const control = new DevelopmentAdmission(gate, undefined, 10);
  control.command({ action: 'acquire', nonce: randomUUID() });
  await sleep(30); assert.equal(gate.accepting, true); control.dispose();
  const candidate = new WorkAdmission(), nonce = randomUUID(), fresh = new DevelopmentAdmission(candidate, nonce, 10);
  fresh.command({ action: 'acquire', nonce }); await sleep(30);
  assert.equal(candidate.accepting, false); fresh.dispose();
});
test('shutdown cannot be undone by an expiring lease', async () => {
  const gate = new WorkAdmission(); gate.resume(); const control = new DevelopmentAdmission(gate, undefined, 10);
  control.command({ action: 'acquire', nonce: randomUUID() }); control.dispose();
  await sleep(30); assert.equal(gate.accepting, false);
  assert.throws(() => control.command({ action: 'release', nonce: randomUUID() }), /shutting down/);
});
