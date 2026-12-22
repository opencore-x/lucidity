import type { CodeReadResult, CodeReadRoutes, VerifiedReadSession } from '@lucidity/shared';
import { pairedLanReadClient, type PairedLanReadIo, type PairedLanTarget } from '@lucidity/shared/paired-lan-reads';

/** The handle refers to native-held, enrolled mTLS credentials. */
export type MobileLanEnrollment = PairedLanTarget & { identityHandle: string };

export type MobileLanTransport = {
  resolveLocal: PairedLanReadIo['resolveLocal'];
  /** The native transport verifies both peers using the credentials for this handle. */
  post(identityHandle: string, ...args: Parameters<PairedLanReadIo['post']>): ReturnType<PairedLanReadIo['post']>;
};

export function probeMobileLanReadRoute(routes: Pick<CodeReadRoutes, 'probe'>, enrollment: MobileLanEnrollment | undefined,
  transport: MobileLanTransport | undefined, signal?: AbortSignal): Promise<CodeReadResult<VerifiedReadSession>> {
  if (!enrollment?.identityHandle || !transport) return Promise.resolve({ state: 'unavailable' });
  const { identityHandle, ...target } = enrollment;
  return routes.probe('lan', scope => {
    let client: ReturnType<typeof pairedLanReadClient>;
    try {
      client = pairedLanReadClient(target, {
        resolveLocal: (hostname, abort) => transport.resolveLocal(hostname, abort),
        post: (...args) => transport.post(identityHandle, ...args),
      });
    } catch {
      return Promise.resolve({ state: 'denied', reason: 'The paired LAN enrollment is invalid.' });
    }
    return client.probe(scope, signal);
  });
}
