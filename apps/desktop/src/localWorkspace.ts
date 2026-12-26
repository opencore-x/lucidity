import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { WORKSPACE_IO_READ_ACTIONS, type WorkspaceIOCommand } from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE, readDeviceProof } from '@lucidity/shared/device-proof-file';
import { z } from 'zod';

class FileReadError extends Error {}
interface Endpoint { computerId: string; port: number; token: string }
export class LocalWorkspaceReader {
  private discovery?: Promise<Endpoint | undefined>;
  private refreshAt = 0;
  private retryAt = 0;
  constructor(private readonly options: { directory?: string; fetch?: typeof fetch; timeoutMs?: number } = {}) {}

  private endpoint(): Promise<Endpoint | undefined> {
    if (!this.discovery || Date.now() >= this.refreshAt) {
      this.refreshAt = Date.now() + 5_000;
      const directory = this.options.directory ?? join(homedir(), '.lucidity');
      this.discovery = Promise.all([
        readFile(join(directory, 'editor-endpoint.json'), 'utf8'), readFile(join(directory, 'chat-token'), 'utf8'),
      ]).then(([raw, secret]) => {
        const value = JSON.parse(raw), token = secret.trim();
        if (value.version !== 1 || typeof value.computerId !== 'string' || !Number.isInteger(value.port)
          || value.port < 1 || value.port > 65535 || !/^[a-f0-9]{48}$/.test(token)) return;
        return { computerId: value.computerId, port: value.port, token };
      }).catch(() => undefined);
    }
    return this.discovery;
  }

  async computerId(refresh = false): Promise<string | undefined> {
    if (refresh) this.refreshAt = 0;
    return (await this.endpoint())?.computerId;
  }

  async deviceRosterLink(refresh = false) {
    const id = await this.computerId(refresh);
    if (!id) return undefined;
    const proof = readDeviceProof(join(this.options.directory ?? join(homedir(), '.lucidity'), COMPUTER_INSTALLATION_PROOF_FILE));
    return proof ? { id, proof } : undefined;
  }

  async addRepositories(computerId: string, paths: string[], scan = false) {
    const endpoint = await this.endpoint();
    if (!endpoint || endpoint.computerId !== computerId) throw Error('Choose folders on the computer running your agents.');
    const route = scan ? '/editor/repository-scan' : '/editor/repositories';
    const response = await (this.options.fetch ?? fetch)(`http://127.0.0.1:${endpoint.port}${route}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(scan ? 300_000 : 30_000),
      headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json', 'X-Lucidity-Computer': computerId },
      body: JSON.stringify({ paths }),
    });
    if (response.status === 404) throw Error(scan ? 'Update Lucidity’s background agent on this computer to scan folders.' : 'Update the daemon on this computer to add repository folders from the app.');
    const body = await response.json();
    if (!response.ok) throw Error(typeof body?.error === 'string' ? body.error : 'Could not add repositories. Refresh the list before retrying.');
    return z.object({ computerId: z.literal(computerId), result: z.array(z.object({ id: z.string(), path: z.string() })) }).parse(body).result;
  }

  async read(computerId: string, command: WorkspaceIOCommand): Promise<{ result: unknown } | undefined> {
    if (!WORKSPACE_IO_READ_ACTIONS.has(command.operation.action) || Date.now() < this.retryAt) return;
    const endpoint = await this.endpoint();
    if (!endpoint || endpoint.computerId !== computerId) return;
    try {
      const response = await (this.options.fetch ?? fetch)(`http://127.0.0.1:${endpoint.port}/editor/read`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.options.timeoutMs ?? 3_000),
        headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json', 'X-Lucidity-Computer': computerId },
        body: JSON.stringify(command),
      });
      if (!response.ok) {
        if (response.status === 400) {
          const body = await response.json() as { error?: unknown };
          if (typeof body.error === 'string') throw new FileReadError(body.error);
        }
        throw new Error('Local endpoint unavailable');
      }
      const body = await response.json() as { computerId?: string; result?: unknown };
      if (body.computerId !== computerId || !Object.hasOwn(body, 'result')) throw new Error('Local endpoint changed');
      return { result: body.result };
    } catch (error) {
      if (error instanceof FileReadError) throw error;
      this.retryAt = Date.now() + 5_000;
      this.refreshAt = 0;
      return;
    }
  }
}
