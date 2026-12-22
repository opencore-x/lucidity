import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  FileUploadReceiptSchema,
  AttachmentReadResultSchema,
  type FileUploadCommand,
  type AttachmentReadCommand,
} from '@lucidity/shared';

const AttachmentSourceSchema = z.object({ path: z.string(), dev: z.number(), ino: z.number(), birthtimeMs: z.number() });
export type AttachmentSource = z.infer<typeof AttachmentSourceSchema>;
type Route = 'upload' | 'read' | 'source';

interface Endpoint {
  computerId: string;
  port: number;
  token: string;
}
interface Proof {
  token: string;
  expiresAt: string;
}

/** The relay proves the account once; attachment bytes then stay on the selected computer. */
export class LocalAttachments {
  private discovery?: Promise<Endpoint | undefined>;
  private discoveredAt = 0;
  private retryAt = 0;
  private proof?: { identity: string; endpoint: Endpoint; promise: Promise<Proof> };
  constructor(
    private options: {
      identity(): string | undefined;
      available?(route: Route): boolean;
      mint(): Promise<Proof>;
      directory?: string;
      fetch?: typeof fetch;
      timeoutMs?: number;
    }
  ) {}

  private endpoint(): Promise<Endpoint | undefined> {
    if (!this.discovery || Date.now() - this.discoveredAt >= 5_000) {
      this.discoveredAt = Date.now();
      const directory = this.options.directory ?? join(homedir(), '.lucidity');
      this.discovery = Promise.all([
        readFile(join(directory, 'editor-endpoint.json'), 'utf8'),
        readFile(join(directory, 'chat-token'), 'utf8'),
      ])
        .then(([raw, secret]) => {
          const value = JSON.parse(raw),
            token = secret.trim();
          if (
            value.version !== 1 ||
            typeof value.computerId !== 'string' ||
            !Number.isInteger(value.port) ||
            value.port < 1 ||
            value.port > 65535 ||
            !/^[a-f0-9]{48}$/.test(token)
          )
            return;
          return { computerId: value.computerId, port: value.port, token };
        })
        .catch(() => undefined);
    }
    return this.discovery;
  }

  private async session(identity: string, endpoint: Endpoint): Promise<Proof> {
    const current = this.proof;
    if (
      current?.identity === identity &&
      current.endpoint.port === endpoint.port &&
      current.endpoint.token === endpoint.token
    ) {
      const value = await current.promise;
      if (Date.parse(value.expiresAt) > Date.now() + 30_000) return value;
    }
    const entry = {
      identity,
      endpoint,
      promise: this.options.mint().then((value) => {
        if (!/^[a-f0-9]{64}$/.test(value.token) || !(Date.parse(value.expiresAt) > Date.now()))
          throw Error('Invalid local attachment session.');
        return value;
      }),
    };
    this.proof = entry;
    return entry.promise;
  }

  private async request(
    computerId: string,
    route: Route,
    command: unknown
  ): Promise<unknown | undefined> {
    const identity = this.options.identity();
    if (!identity || Date.now() < this.retryAt || this.options.available?.(route) === false) return;
    const endpoint = await this.endpoint();
    if (!endpoint || endpoint.computerId !== computerId) return;
    const check = () => {
      if (this.options.identity() !== identity) throw Error('The account or computer changed. Attach the file again on the current computer.');
    };
    try {
      check();
      const proof = await this.session(identity, endpoint);
      check();
      if (this.options.available?.(route) === false) return;
      const response = await (this.options.fetch ?? fetch)(
        `http://127.0.0.1:${endpoint.port}/attachments/${route}`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
          headers: {
            Authorization: `Bearer ${endpoint.token}`,
            'Content-Type': 'application/json',
            'X-Lucidity-Computer': computerId,
            'X-Lucidity-Attachment-Session': proof.token,
          },
          body: JSON.stringify(command),
        }
      );
      check();
      if (route === 'source' && [400, 404].includes(response.status)) return;
      if (!response.ok) throw Error('Local attachment transfer unavailable.');
      const value = await response.json();
      check();
      if (this.options.available?.(route) === false) return;
      return value;
    } catch (error) {
      this.proof = undefined;
      this.discovery = undefined;
      this.retryAt = Date.now() + 5_000;
      check();
      return undefined;
    }
  }

  async upload(computerId: string, command: FileUploadCommand) {
    const value = await this.request(computerId, 'upload', command);
    if (value === undefined) return;
    const receipt = FileUploadReceiptSchema.parse(value);
    // Separate HTTP requests can arrive out of order. Local latency is small; keep one slice in flight.
    return { ...receipt, inFlight: 1 };
  }
  async read(computerId: string, command: AttachmentReadCommand) {
    const value = await this.request(computerId, 'read', command);
    return value === undefined ? undefined : AttachmentReadResultSchema.parse(value);
  }
  async source(computerId: string, command: Pick<AttachmentReadCommand, 'requestId' | 'attachmentId'>) {
    const value = await this.request(computerId, 'source', command);
    return z.object({ source: AttachmentSourceSchema.optional() }).safeParse(value).data?.source;
  }
}
