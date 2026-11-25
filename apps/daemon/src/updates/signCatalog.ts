import { createReadStream } from 'node:fs';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { ReleaseCatalogSchema, assertCatalogEvolution } from '@lucidity/shared';
import { verifyReleaseManifest } from './releases.js';

/** Local release tooling only. Runtime installations receive public keys, never this key. */
export async function signReleaseCatalog(input: unknown, options: {
  keyId: string; privateKey: string; keys: Record<string, string>;
  artifacts: Record<string, string>; previous?: string; now?: number;
}): Promise<string> {
  const catalog = ReleaseCatalogSchema.parse(input);
  const key = createPrivateKey(options.privateKey);
  const trusted = options.keys[options.keyId];
  if (key.asymmetricKeyType !== 'ed25519' || !trusted || !createPublicKey(key).export({ type: 'spki', format: 'der' })
    .equals(createPublicKey(trusted).export({ type: 'spki', format: 'der' })))
    throw new Error('Signing key must match a trusted Ed25519 bootstrap key');
  let previous;
  if (options.previous) {
    // Historical catalogs may have expired. Verify their signature and full schema at
    // their issue time; the newly signed catalog must still be fresh now.
    if (Buffer.byteLength(options.previous) > 128 * 1024) throw new Error('Previous catalog exceeds size limit');
    const envelope = JSON.parse(options.previous);
    const issuedAt = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8')).issuedAt;
    previous = verifyReleaseManifest(options.previous, { keys: options.keys, channel: catalog.channel, now: Date.parse(issuedAt) }).manifest;
    if (previous.schema !== 2 || catalog.sequence <= previous.sequence) throw new Error('Catalog sequence must advance from a version-2 predecessor');
    assertCatalogEvolution(previous, catalog);
  } else if (catalog.sequence !== 1) throw new Error('Supply the previous signed catalog after the first sequence');
  for (const daemon of catalog.daemons) {
    if (previous?.daemons.some((entry) => entry.artifact.version === daemon.artifact.version)) continue;
    const release = daemon.artifact;
    const artifacts = [[release.version, release], ...Object.entries(release.runtimeArchives ?? {})
      .map(([platform, artifact]) => [`${release.version}:${platform}`, artifact] as const)] as const;
    for (const [identity, artifact] of artifacts) {
      const path = options.artifacts[identity];
      if (!path) throw new Error(`Missing verified archive for ${identity}`);
      if ((await stat(path)).size !== artifact.bytes) throw new Error(`Archive size differs for ${identity}`);
      const hash = createHash('sha512');
      for await (const bytes of createReadStream(path)) hash.update(bytes);
      if (`sha512-${hash.digest('base64')}` !== artifact.integrity) throw new Error(`Archive integrity differs for ${identity}`);
    }
  }
  const payload = Buffer.from(JSON.stringify(catalog));
  const output = JSON.stringify({ keyId: options.keyId, payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') });
  verifyReleaseManifest(output, { keys: options.keys, channel: catalog.channel, now: options.now });
  return output;
}
