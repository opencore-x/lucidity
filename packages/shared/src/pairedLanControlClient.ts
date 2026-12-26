import { DEVICE_INSTALLATION_PROOF_HEADER, DeviceInstallationProofSchema } from './accountDevices.js';
import { isHostedApiUrl } from './constants.js';
import { PAIRED_LAN_ENROLLMENT_PATH } from './pairedLanEnrollment.js';

export type LanControlIdentity = Readonly<{ credential: string; installationProof: string }>;

/** This client talks to the configured hosted control plane, never to a discovered peer. */
export function pairedLanControlClient(apiUrl: string, fetcher = fetch) {
  if (!isHostedApiUrl(apiUrl)) throw Error('Paired LAN enrollment requires the hosted API.');
  return async (identity: LanControlIdentity, path: string, method: string, signal: AbortSignal, body?: unknown) => {
    if (!identity.credential || !DeviceInstallationProofSchema.safeParse(identity.installationProof).success)
      throw Error('Missing paired LAN installation proof.');
    const response = await fetcher(new URL(PAIRED_LAN_ENROLLMENT_PATH + path, apiUrl), {
      method, signal, redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + identity.credential,
        [DEVICE_INSTALLATION_PROOF_HEADER]: identity.installationProof, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      async json(): Promise<unknown> {
        const announced = Number(response.headers.get('Content-Length'));
        if (announced > 32 * 1024) throw Error('Oversized paired LAN control reply.');
        const text = await response.text();
        if (text.length > 32 * 1024) throw Error('Oversized paired LAN control reply.');
        return JSON.parse(text);
      },
    };
  };
}
