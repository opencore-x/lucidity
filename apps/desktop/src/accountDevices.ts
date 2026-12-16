import { DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, DeviceListSchema, type DeviceList, type RegisterDevice } from '@lucidity/shared';

export class DeviceRemovedError extends Error {}

export class AccountDevicesClient {
  constructor(private readonly apiUrl: string, private readonly credential: () => string | undefined,
    private readonly fetcher: typeof fetch = fetch) {}
  async register(profile: RegisterDevice, proof?: string, computerProof?: string): Promise<void> {
    await this.call('/current', 'PUT', profile, {
      ...(proof ? { [DEVICE_INSTALLATION_PROOF_HEADER]: proof } : {}),
      ...(computerProof ? { [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: computerProof } : {}),
    });
  }
  async list(): Promise<DeviceList> { return DeviceListSchema.parse(await this.call('')); }
  async rename(id: string, name: string): Promise<void> { await this.call(`/${encodeURIComponent(id)}`, 'PATCH', { name }); }
  async remove(id: string): Promise<void> { await this.call(`/${encodeURIComponent(id)}`, 'DELETE'); }
  async reviewed(through: string): Promise<void> { await this.call('/reviewed', 'POST', { through }); }
  private async call(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<unknown> {
    const credential = this.credential();
    if (!credential) throw new Error('Sign in to manage your devices.');
    const response = await this.fetcher(new URL(`/api/devices${path}`, this.apiUrl), {
      method, headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json', ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000), redirect: 'error',
    });
    if (credential !== this.credential()) throw new Error('Your account changed. Reopen Devices.');
    if (!response.ok) {
      const value = await response.json().catch(() => ({}));
      if (response.status === 401 && value.code === 'DEVICE_REVOKED') throw new DeviceRemovedError('This device was removed. Sign in again.');
      throw new Error(response.status === 404 ? 'Update the Lucidity server to manage saved devices.' : typeof value.error === 'string' ? value.error : 'Could not update your devices. Try again.');
    }
    return response.status === 204 ? undefined : response.json();
  }
}
