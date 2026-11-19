import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkAdmission } from './admission.js';
import { DevelopmentAdmission, developmentStartupNonce } from './developmentAdmission.js';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test('a committed daemon restarts normally while another update is only prepared', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-startup-'));
  const maintenance = join(directory, 'installations/.maintenance');
  mkdirSync(maintenance, { recursive: true, mode: 0o700 });
  const slot = '0.9.6-dev-1111111111111111', nonce = randomUUID();
  const env = { LUCIDITY_DEVELOPMENT_SLOT: slot, LUCIDITY_DEVELOPMENT_NONCE: nonce };
  try {
    for (const phase of [undefined, 'prepared', 'activating', 'verifying', 'recovery_required']) {
      writeFileSync(join(maintenance, 'development.json'), JSON.stringify({ schema: 1, active: slot,
        ...(phase ? { pending: { phase, candidate: '0.9.6-dev-2222222222222222', previous: slot, nonce: randomUUID() } } : {}) }), { mode: 0o600 });
      assert.equal(await developmentStartupNonce(directory, env), !phase || phase === 'prepared' ? undefined : nonce, String(phase));
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('a candidate still starts paused until it is committed', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-startup-'));
  const maintenance = join(directory, 'installations/.maintenance');
  mkdirSync(maintenance, { recursive: true, mode: 0o700 });
  const slot = '0.9.6-dev-2222222222222222', nonce = randomUUID();
  try {
    writeFileSync(join(maintenance, 'development.json'), JSON.stringify({ schema: 1,
      active: '0.9.6-dev-1111111111111111', pending: { phase: 'prepared', candidate: slot, nonce } }), { mode: 0o600 });
    assert.equal(await developmentStartupNonce(directory, { LUCIDITY_DEVELOPMENT_SLOT: slot, LUCIDITY_DEVELOPMENT_NONCE: nonce }), nonce);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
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
