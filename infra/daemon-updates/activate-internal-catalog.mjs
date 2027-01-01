import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, createPublicKey, verify } from 'node:crypto';

export const catalogPath = '/computer-releases/catalogs/internal.json';
export const catalogOrigin = 'https://catalog.lucidity.build';
export const limit = 128 * 1024;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function envelope(raw, keys) {
  assert(Buffer.byteLength(raw) <= limit, 'Oversized catalog');
  const { keyId, payload, signature } = JSON.parse(raw);
  assert(Object.hasOwn(keys, keyId), 'Unknown catalog key');
  const key = createPublicKey(keys[keyId]);
  const bytes = Buffer.from(payload, 'base64');
  assert(key.asymmetricKeyType === 'ed25519' && bytes.toString('base64') === payload &&
    verify(null, bytes, key, Buffer.from(signature, 'base64')), 'Invalid catalog signature');
  const entry = JSON.parse(bytes.toString('utf8'));
  assert(entry.schema === 2 && entry.channel === 'internal' && Number.isSafeInteger(entry.sequence) && entry.sequence > 0,
    'Expected a version-2 internal catalog');
  return entry;
}

export function assertAppendOnly(previous, next) {
  assert.equal(next.sequence, previous.sequence + 1, 'Catalog must advance by one sequence');
  assert(next.distributionPaused === false, 'Distribution is paused');
  const { sequence: _oldSequence, issuedAt: _oldIssue, expiresAt: _oldExpiry, clients: oldClients, daemons: oldDaemons, ...oldPolicy } = previous;
  const { sequence: _nextSequence, issuedAt: _nextIssue, expiresAt: _nextExpiry, clients, daemons, ...policy } = next;
  assert.deepEqual(policy, oldPolicy, 'Hosted activation cannot change catalog policy');
  assert.deepEqual(clients.slice(0, oldClients.length), oldClients, 'Hosted activation cannot rewrite or retire a client');
  assert.deepEqual(daemons.slice(0, oldDaemons.length), oldDaemons, 'Hosted activation cannot rewrite or remove a daemon');
}

export function verifyActivation({ installed, keys, expected, raw, now = Date.now() }) {
  assert.equal(typeof raw, 'string');
  assert.match(expected, /^[a-f0-9]{64}$/, 'Pin the previous envelope SHA-256');
  const next = envelope(raw, keys);
  const start = Date.parse(next.issuedAt), end = Date.parse(next.expiresAt);
  assert(start <= now + 300_000 && end > now && end > start && end - start <= 30 * 86400_000,
    'New catalog is outside its validity window');
  if (installed === raw) return;
  assert.equal(sha256(installed), expected, 'Installed catalog changed since preflight');
  assertAppendOnly(envelope(installed, keys), next);
}
