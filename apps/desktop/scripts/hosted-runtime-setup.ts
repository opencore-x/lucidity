import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Parser } from 'tar';
import type { DaemonRelease } from '@lucidity/shared';
import { extractSetupArchive, maxSetupBytes, setupArchiveName } from '../src/daemonSetupArchive.js';
import { prepareDaemonSetup } from './daemon-setup-payload.js';

export function hostedNodeProbeTimeout(platform: string, host: Pick<NodeJS.Process, 'platform' | 'arch'> = process) {
  // Launching a system binary under Rosetta does not warm translation for the staged Intel Node.
  return platform === 'darwin-x64' && host.platform === 'darwin' && host.arch === 'arm64' ? 90_000 : 30_000;
}

export function catalogTrust(raw: string, expectedSha256: string) {
  assert(raw && raw.length <= 32 * 1024, 'Set the reviewed Desktop catalog public key map');
  let input;
  try { input = JSON.parse(raw); }
  catch { throw Error('Expected a JSON catalog public key map'); }
  assert(input && typeof input === 'object' && !Array.isArray(input), 'Expected a catalog public key map');
  const entries = Object.entries(input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  assert(entries.length > 0 && entries.every(([id, pem]) => /^[A-Za-z0-9_.-]{1,100}$/.test(id) &&
    typeof pem === 'string' && /^-----BEGIN PUBLIC KEY-----\s/.test(pem) && createPublicKey(pem).asymmetricKeyType === 'ed25519'),
  'Catalog trust must contain only reviewed Ed25519 public keys');
  const keys = Object.fromEntries(entries) as Record<string, string>;
  const sha256 = createHash('sha256').update(JSON.stringify(keys)).digest('hex');
  assert.equal(sha256, expectedSha256, 'Catalog trust differs from the reviewed SHA-256');
  return { keys, sha256 };
}

type StageArchive = { platform: string; files: number; unpackedBytes: number; sha256: string };

/** The caller authenticates the GitHub ZIP and tar digest before this reads headers. */
export async function inspectRuntimeArchive(input: string, archive: StageArchive) {
  const node = archive.platform === 'win32-x64' ? 'node.exe' : 'node';
  const names = new Set<string>();
  const files: Record<string, string> = Object.create(null);
  let bytes = 0;
  const parser = new Parser({
    strict: true, maxDecompressionRatio: 1000, maxMetaEntrySize: 64 * 1024,
    filter(name, entry) {
      const lower = name.toLowerCase();
      const expectedRoot = name === node || name === 'node-LICENSE' || name.startsWith('npm/') || name.startsWith('lucidity/');
      const safe = name.length <= 240 && name.split('/').every(part => /^[a-zA-Z0-9_@.+-]+$/.test(part) &&
        part !== '.' && part !== '..' && !/[. ]$/.test(part) &&
        !/^(?:\.git|\.npmrc|\.env.*|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) && !/\.(p8|p12|key)$/i.test(name);
      if (!('type' in entry) || entry.type !== 'File' || !safe || !expectedRoot || names.has(lower) || names.size >= 20000 ||
          !Number.isSafeInteger(entry.size) || entry.size < 0 || (bytes += entry.size) > maxSetupBytes) {
        parser.abort(Error('Unsafe, duplicate or oversized staged runtime file'));
        return false;
      }
      names.add(lower);
      return true;
    },
    onReadEntry(entry) {
      const hash = createHash('sha256');
      entry.on('data', chunk => hash.update(chunk));
      entry.on('end', () => { files[entry.path] = hash.digest('hex'); });
    },
  });
  const sourceHash = createHash('sha256');
  await pipeline(createReadStream(input), new Transform({
    transform(chunk, _encoding, done) {
      sourceHash.update(chunk);
      done(null, chunk);
    },
  }), parser);
  assert.equal(sourceHash.digest('hex'), archive.sha256, 'Staged runtime archive changed before extraction');
  assert(Object.keys(files).length === archive.files && bytes === archive.unpackedBytes, 'Staged runtime inventory differs from its receipt');
  for (const name of [node, 'node-LICENSE', 'npm/bin/npm-cli.js', 'lucidity/.lucidity-release.json'])
    assert(Object.hasOwn(files, name), `Staged runtime is missing ${name}`);
  return { node, files };
}

export async function assembleHostedSetup(input: string, archive: StageArchive, release: DaemonRelease,
  trust: ReturnType<typeof catalogTrust>, output: string) {
  const { files, node } = await inspectRuntimeArchive(input, archive);
  const extracted = join(dirname(input), 'extracted');
  await link(input, join(dirname(input), setupArchiveName));
  await rm(input);
  await mkdir(extracted, { mode: 0o700 });
  try {
    await extractSetupArchive(dirname(input), files, node, extracted, archive.sha256);
    return await prepareDaemonSetup({
      metadata: { schema: 1, platform: archive.platform, apiUrl: 'https://api.lucidity.build',
        bootstrap: { channel: 'internal', feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json', keys: trust.keys, release } },
      runtimeDirectory: join(extracted, 'lucidity'), npmDirectory: join(extracted, 'npm'), nodeBinary: join(extracted, node),
      nodeLicense: join(extracted, 'node-LICENSE'),
    }, output);
  } finally { await rm(extracted, { recursive: true, force: true }); }
}
