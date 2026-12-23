import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { once } from 'node:events';
import { publishHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import { OfflineReadDenied, type ScopedComputerReads } from '../scopedReads.js';
import type { HostReadGrants } from './grants.js';

const bodyLimit = 2048;

async function requestBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimit) throw new OfflineReadDenied();
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new OfflineReadDenied(); }
}

function reply(res: ServerResponse, status: number, body?: unknown) {
  if (res.destroyed) return;
  const json = body === undefined ? undefined : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(json);
}

/** Serve one read route under the daemon-owned private directory. No TCP
 * listener and no IPC method can issue a grant or run a control command.
 */
export async function startHostReadIpc(grants: HostReadGrants, reads: ScopedComputerReads, signal?: AbortSignal) {
  await assertPrivateControlPath(grants.directory, true);
  const socketPath = join(grants.directory, `r-${randomUUID().slice(0, 8)}.sock`);
  if (Buffer.byteLength(socketPath) >= 104) throw Error('Host read socket path is too long.');
  let closed = false;
  const server = createServer({ requestTimeout: 5000, headersTimeout: 3000, keepAliveTimeout: 1000 }, (req, res) => {
    void serve(req, res).catch(error => reply(res, error instanceof OfflineReadDenied ? 403 : 500));
  });
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const current = () => !closed && !signal?.aborted && !res.destroyed ? grants.session(token) : undefined;
    const session = current();
    if (req.method !== 'POST' || req.headers.origin !== undefined || !session)
      throw new OfflineReadDenied();
    if (req.url === '/verify') {
      reply(res, 200, { peer: session.peer, expiresAt: session.lease.expiresAt });
      return;
    }
    if (req.url !== '/read') throw new OfflineReadDenied();
    const body = await requestBody(req);
    const result = await reads.read(body, current);
    if (!current()) throw new OfflineReadDenied();
    reply(res, 200, result);
  }
  server.listen({ path: socketPath, readableAll: false, writableAll: false });
  await once(server, 'listening');
  try { await publishHostReadSocket(grants.directory, socketPath); }
  catch (error) {
    const stopped = new Promise<void>(resolve => server.close(() => resolve()));
    server.closeAllConnections();
    await stopped;
    throw error;
  }
  let closing: Promise<void> | undefined;
  return {
    socketPath,
    close() {
      if (!closing) {
        closed = true;
        closing = new Promise<void>((resolve, reject) =>
          server.close(error => error ? reject(error) : resolve())).then(async () => {
          // The installation lease still belongs to this process.
          const locator = join(grants.directory, 'socket');
          try {
            const info = await assertPrivateControlPath(locator, false);
            if (info.size === 15 && join(grants.directory, await readFile(locator, 'utf8')) === socketPath)
              await unlink(locator);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        });
        server.closeAllConnections();
      }
      return closing;
    },
  };
}
