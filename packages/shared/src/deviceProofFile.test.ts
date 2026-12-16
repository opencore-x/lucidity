import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadOrCreateDeviceProof, readDeviceProof } from './deviceProofFile.js';

test('Node installations keep a private proof across clients and preserve invalid saved files', t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-device-proof-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = join(directory, 'host-proof');
  const app = join(directory, 'app-proof');
  const proof = loadOrCreateDeviceProof(host);
  assert.match(proof ?? '', /^[a-f0-9]{64}$/);
  assert.equal(loadOrCreateDeviceProof(host), proof);
  assert.equal(readDeviceProof(host), proof);
  assert.notEqual(loadOrCreateDeviceProof(app), proof);
  if (process.platform !== 'win32') assert.equal(statSync(host).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(directory).sort(), ['app-proof', 'host-proof']);
  writeFileSync(app, 'invalid');
  assert.equal(loadOrCreateDeviceProof(app), undefined);
  assert.equal(readDeviceProof(app), undefined);
});
