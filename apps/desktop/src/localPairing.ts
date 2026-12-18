import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isHostedApiUrl } from '@lucidity/shared';
import { z } from 'zod';
import { setupRequest, SetupRequestError, setupResponse } from './setupRequest.js';

const credentials = z.object({ apiKey: z.string().regex(/^luc_[A-Za-z0-9_-]+$/), apiUrl: z.string().url() });
const pending = z.object({ key: credentials.shape.apiKey, apiUrl: credentials.shape.apiUrl,
  code: z.string().regex(/^[A-F0-9]{24}$/), setup: z.object({ accountId: z.string(), computerId: z.string() }).optional() });

async function optionalFile(path: string) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.size > 8 * 1024 * 1024) throw Error('Invalid local setup file.');
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

export interface LocalIdentity {
  id?: string;
  configHash?: string;
  owner?: string;
  previousOwner?: string;
}

/** Read only in the main process. A hostname (or a stale editor endpoint) isn't proof of ownership. */
export class LocalPairing {
  constructor(private readonly directory: string, private readonly apiUrl: string,
    private readonly request: typeof fetch = fetch) {}

  private async owner(apiUrl: string, key: string) {
    if (new URL(apiUrl).origin !== new URL(this.apiUrl).origin && !(isHostedApiUrl(apiUrl) && isHostedApiUrl(this.apiUrl)))
      throw Error('This computer is configured for another server.');
    const response = await setupRequest(this.request, new URL('/api/users/me', this.apiUrl), {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) return;
    if (!response.ok) throw new SetupRequestError('server');
    const owner = z.object({ id: z.string().min(1) }).safeParse(await setupResponse(response));
    if (!owner.success) throw new SetupRequestError('server');
    return owner.data.id;
  }

  async identity(): Promise<LocalIdentity> {
    const [raw, id] = await Promise.all(['config.json', 'computer-id'].map(name => optionalFile(join(this.directory, name))));
    const identity = { id: id === undefined ? undefined : z.string().uuid().parse(id.trim()) };
    if (raw === undefined) return identity;
    const config = credentials.parse(JSON.parse(raw));
    const configHash = createHash('sha256').update(raw).digest('hex');
    const owner = await this.owner(config.apiUrl, config.apiKey);
    // Keep only a hash binding. A revoked key must not transfer another
    // account's settings to whoever signs into the desktop next.
    const proof = join(this.directory, 'desktop-pairing-owner.json');
    if (owner) {
      const record = JSON.stringify({ configHash, owner });
      if (await optionalFile(proof) !== record) {
        const tmp = proof + '.' + randomUUID();
        await writeFile(tmp, record, { flag: 'wx', mode: 0o600 });
        try { await rename(tmp, proof); }
        finally { await rm(tmp, { force: true }); }
      }
      return { ...identity, configHash, owner };
    }
    const previous = JSON.parse(await optionalFile(proof) ?? '{}');
    return { ...identity, configHash, previousOwner: previous.configHash === configHash ? previous.owner : undefined };
  }

  async approvedPending(accountId: string, computerId: string) {
    const raw = await optionalFile(join(this.directory, 'setup-pending.json'));
    if (!raw) return;
    const record = pending.parse(JSON.parse(raw));
    if (record.setup?.computerId === computerId && record.setup.accountId === accountId &&
        await this.owner(record.apiUrl, record.key) === accountId) return record.code;
  }

  // An approval can succeed even when its response never arrives. Never finish
  // another account's pending approval, or cancel an approved code to retry it.
  async pendingOwner(code: string) {
    const raw = await optionalFile(join(this.directory, 'setup-pending.json'));
    if (raw === undefined) throw Error('Missing local approval.');
    const record = pending.parse(JSON.parse(raw));
    if (record.code !== code) throw Error('Local approval changed.');
    return this.owner(record.apiUrl, record.key);
  }
}
