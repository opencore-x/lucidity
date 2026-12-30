// Installed on the catalog origin as a fixed SSH command. No repo or npm dependencies.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const limit = 128 * 1024;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function envelope(raw, keys) {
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

async function readCatalog(path) {
  const info = await lstat(path);
  assert(info.isFile() && info.size <= limit, 'Invalid installed catalog');
  return readFile(path, 'utf8');
}

export async function activate({ path, backups, keys, expected, raw, now = Date.now() }) {
  assert.match(expected, /^[a-f0-9]{64}$/, 'Pin the previous envelope SHA-256');
  const next = envelope(raw, keys);
  const start = Date.parse(next.issuedAt), end = Date.parse(next.expiresAt);
  assert(start <= now + 300_000 && end > now && end > start && end - start <= 30 * 86400_000,
    'New catalog is outside its validity window');
  const lock = join(dirname(path), '.internal-catalog.lock');
  await mkdir(lock, { mode: 0o700 });
  const pending = join(dirname(path), `.internal-${randomUUID()}.tmp`);
  try {
    const installed = await readCatalog(path);
    if (installed === raw) return sha256(raw);
    assert.equal(sha256(installed), expected, 'Installed catalog changed since preflight');
    assertAppendOnly(envelope(installed, keys), next);
    const backup = join(backups, expected + '.json');
    try { await writeFile(backup, installed, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      assert.equal(await readCatalog(backup), installed, 'Existing catalog backup differs');
    }
    await writeFile(pending, raw, { flag: 'wx', mode: 0o644 });
    await rename(pending, path);
    return sha256(raw);
  } finally {
    try { await unlink(pending); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rmdir(lock);
  }
}

async function main() {
  assert.equal(process.argv.length, 2, 'The origin command accepts a request on stdin only');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    assert(size <= 2 * limit, 'Oversized activation request');
    chunks.push(chunk);
  }
  const { expected, raw } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  assert(typeof raw === 'string', 'Missing signed catalog');
  const keys = JSON.parse(await readFile('/etc/lucidity/desktop-catalog-public-keys.json', 'utf8'));
  console.log(await activate({ expected, raw, keys,
    path: '/opt/apps/lucidity-updates/public/computer-releases/catalogs/internal.json',
    backups: '/opt/apps/lucidity-updates/catalog-backups' }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
