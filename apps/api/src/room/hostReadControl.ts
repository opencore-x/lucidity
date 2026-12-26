import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, DeviceInstallationProofSchema,
  HOST_READ_CONTROL_MS, HostReadEvidenceSchema, HostReadOfferSchema, type HostReadEvidence,
} from '@lucidity/shared';

type Binding = Omit<HostReadEvidence, 'id' | 'issuedAt' | 'expiresAt' | 'release' | 'tokenDigest'>;
type Schema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/** Ephemeral offers. The host must authenticate independently to claim one,
 * and each poll rechecks the device, pairing and compatibility verdict.
 */
export function createHostReadControl<E extends HostReadEvidence = HostReadEvidence>(options: {
  enabled(): boolean;
  /** Null when the host cannot be judged yet, which is not a refusal. */
  desktop(c: Context, release: string): Promise<(Binding & Partial<E>) | null | undefined>;
  host(c: Context): Promise<{ accountId: string; principal: string } | undefined>;
  current(evidence: E): Promise<boolean | null>;
  now?: () => number;
  /** A grant with another scope brings its own strict shapes. */
  contract?: { offer: Schema<{ release: string; tokenDigest: string }>; evidence: Schema<E>; maxSize: number };
}) {
  const app = new Hono();
  const contract = options.contract ?? { offer: HostReadOfferSchema,
    evidence: HostReadEvidenceSchema as unknown as Schema<E>, maxSize: 1024 };
  const offers = new Map<string, E>();
  const now = options.now ?? Date.now;
  // Offers live in memory, so for one offer lifetime after a restart an empty map proves nothing.
  const startedAt = now();
  const restarted = () => now() - startedAt < HOST_READ_CONTROL_MS;
  const withdrawn = new Set<string>();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!options.enabled()) return c.body(null, 404);
    await next();
  });
  app.post('/', bodyLimit({ maxSize: contract.maxSize }), async c => {
    const offer = contract.offer.safeParse(await c.req.json().catch(() => undefined));
    if (!offer.success) return c.body(null, 400);
    const installation = DeviceInstallationProofSchema.safeParse(c.req.header(DEVICE_INSTALLATION_PROOF_HEADER));
    const computer = DeviceInstallationProofSchema.safeParse(c.req.header(DEVICE_LOCAL_COMPUTER_PROOF_HEADER));
    if (!installation.success || !computer.success) return c.body(null, 403);
    const binding = await options.desktop(c, offer.data.release);
    if (binding === null) return c.body(null, 503);
    if (!binding || hash(installation.data) !== binding.desktopProof || hash(computer.data) !== binding.hostProof)
      return c.body(null, 403);
    const issuedAt = now();
    const parsed = contract.evidence.safeParse({ ...binding, ...offer.data, id: randomUUID(),
      issuedAt, expiresAt: issuedAt + HOST_READ_CONTROL_MS });
    if (!parsed.success) return c.body(null, 403);
    const evidence = parsed.data;
    const verdict = await options.current(evidence);
    if (verdict === null) return c.body(null, 503);
    if (!verdict) return c.body(null, 403);
    for (const [account, record] of offers) if (record.expiresAt <= now()) offers.delete(account);
    if (offers.size >= 1024 && !offers.has(evidence.accountId)) return c.body(null, 503);
    offers.set(evidence.accountId, evidence);
    withdrawn.delete(evidence.accountId);
    // Acceptance does not imply daemon persistence.
    return c.body(null, 202);
  });
  app.get('/', async c => {
    const host = await options.host(c);
    if (!host) return c.body(null, 403);
    const evidence = offers.get(host.accountId);
    if (!evidence) return c.body(null, restarted() && !withdrawn.has(host.accountId) ? 503 : 204);
    if (evidence.host !== host.principal) return c.body(null, 204);
    const verdict = evidence.expiresAt > now() ? await options.current(evidence) : false;
    if (offers.get(host.accountId) !== evidence) return c.body(null, 409);
    if (verdict === false || evidence.expiresAt <= now()) {
      offers.delete(host.accountId);
      if (restarted()) withdrawn.add(host.accountId);
      return c.body(null, 204);
    }
    if (verdict === null) return c.body(null, 503);
    return c.json(evidence);
  });
  return app;
}
