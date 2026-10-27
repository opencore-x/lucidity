import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { DaemonReleaseManifestSchema, type DaemonUpdateChannel } from '@lucidity/shared';

const MAX_MANIFEST_BYTES = 128 * 1024;
const EnvelopeSchema = z.object({
  keyId: z.string().min(1).max(100),
  payload: z.string().min(1).max(MAX_MANIFEST_BYTES),
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
}).strict();

export const ManifestCheckpointSchema = z.object({
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type ManifestCheckpoint = z.infer<typeof ManifestCheckpointSchema>;

/** Trusted keys come from the bootstrap installation, never from the downloaded envelope. */
export function verifyReleaseManifest(raw: string, options: {
  keys: Readonly<Record<string, string>>;
  channel: DaemonUpdateChannel;
  now?: number;
  checkpoint?: ManifestCheckpoint;
}) {
  if (Buffer.byteLength(raw) > MAX_MANIFEST_BYTES) throw new Error('Release manifest exceeds size limit');
  const envelope = EnvelopeSchema.parse(JSON.parse(raw));
  const pem = Object.hasOwn(options.keys, envelope.keyId) ? options.keys[envelope.keyId] : undefined;
  if (!pem) throw new Error('Unknown release signing key');
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Release signing key must be Ed25519');
  const payload = Buffer.from(envelope.payload, 'base64');
  if (payload.toString('base64') !== envelope.payload) throw new Error('Invalid manifest encoding');
  if (!verify(null, payload, key, Buffer.from(envelope.signature, 'base64')))
    throw new Error('Release signature verification failed');
  const manifest = DaemonReleaseManifestSchema.parse(JSON.parse(payload.toString('utf8')));
  if (manifest.channel !== options.channel) throw new Error('Release channel mismatch');
  const now = options.now ?? Date.now();
  if (!Number.isFinite(now)) throw new Error('Invalid verification clock');
  if (Date.parse(manifest.issuedAt) > now + 5 * 60_000) throw new Error('Release manifest is from the future');
  if (Date.parse(manifest.expiresAt) <= now) throw new Error('Release manifest has expired');
  const checkpoint = { sequence: manifest.sequence, digest: createHash('sha256').update(payload).digest('hex') };
  const previous = options.checkpoint && ManifestCheckpointSchema.parse(options.checkpoint);
  if (previous && (checkpoint.sequence < previous.sequence ||
    (checkpoint.sequence === previous.sequence && checkpoint.digest !== previous.digest)))
    throw new Error('Release manifest replay or sequence reuse');
  return { manifest, checkpoint };
}

/** Stable cohorts without publishing computer IDs in the release feed. */
export function daemonRolloutBucket(computerId: string, salt: string): number {
  const digest = createHash('sha256').update(JSON.stringify([salt, computerId])).digest();
  return digest.readUInt32BE(0) / 0x1_0000_0000 * 100;
}
