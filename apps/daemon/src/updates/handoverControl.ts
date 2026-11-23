import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, request, type IncomingMessage } from 'node:http';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const descriptorSchema = z.object({
  protocol: z.literal(1), port: z.number().int().min(1).max(65535),
  instance: z.string().uuid(), key: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const commandSchema = z.object({
  protocol: z.literal(1), instance: z.string().uuid(), request: z.string().uuid(),
  issuedAt: z.number().int().nonnegative(), id: z.string().uuid(), action: z.enum(['prepare', 'cancel', 'shutdown']),
}).strict();
const replySchema = commandSchema.extend({ state: z.enum(['pending', 'prepared', 'cancelled', 'stopping', 'failed']) }).strict();
type Action = z.infer<typeof commandSchema>['action'];
const success = { prepare: 'prepared', cancel: 'cancelled', shutdown: 'stopping' } as const;
export type HandoverControlDescriptor = z.infer<typeof descriptorSchema>;
export type HandoverControlReply = z.infer<typeof replySchema>;
export function parseHandoverControlDescriptor(value: unknown): HandoverControlDescriptor {
  const parsed = descriptorSchema.safeParse(value);
  if (!parsed.success) throw Error('Invalid private control descriptor');
  return parsed.data;
}
type Service = { prepareHandover(id: string): Promise<void>; cancelHandover(id: string): Promise<void>;
  prepareShutdown?(id: string): Promise<void>; commitShutdown?(id: string): void };
const limit = 2048;
const signatureHeader = 'x-lucidity-handover-signature';

function signature(key: string, direction: 'request' | 'reply', body: string) {
  return createHmac('sha256', Buffer.from(key, 'hex')).update(`lucidity-handover-v1:${direction}\n`).update(body).digest('hex');
}
function authentic(key: string, direction: 'request' | 'reply', body: string, value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
    && timingSafeEqual(Buffer.from(signature(key, direction, body), 'hex'), Buffer.from(value, 'hex'));
}
async function boundedBody(message: IncomingMessage) {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of message) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('Control message exceeds limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Explicitly started by a trusted owner. The descriptor is a secret capability:
 * it must travel through inherited IPC or verified owner-only storage, never a
 * relay, log, argv or ordinary bootstrap JSON. Production provisioning is separate.
 * A new server always has a new key and instance; old drain replies are unusable.
 */
export async function startHandoverControl(service: Service) {
  const key = randomBytes(32).toString('hex'), instance = randomUUID();
  const seen = new Map<string, number>();
  const operations = new WeakMap<Promise<void>, { state: HandoverControlReply['state'] }>();
  let cancellationEpoch = 0;
  let closing = false;
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 5000, headersTimeout: 5000 }, (req, res) => {
    res.setHeader('Connection', 'close');
    res.setHeader('Cache-Control', 'no-store');
    const reject = (status: number) => { res.statusCode = status; res.end(); };
    // An absolute body deadline also bounds slow trickles (Node's request timeout
    // sweeper need not run immediately). It never cancels an accepted operation.
    const deadline = setTimeout(() => req.destroy(), 5000);
    req.once('close', () => clearTimeout(deadline));
    if (closing) return reject(503);
    if (req.method !== 'POST' || req.url !== '/handover') return reject(404);
    if (req.headers['content-type'] !== 'application/json' || req.headers.origin
      || req.headers['content-encoding'] || req.headers.expect) return reject(400);
    void (async () => {
      const body = await boundedBody(req);
      if (!authentic(key, 'request', body, req.headers[signatureHeader])) return reject(401);
      const parsed = commandSchema.safeParse(JSON.parse(body));
      if (!parsed.success) return reject(400);
      const command = parsed.data, now = Date.now();
      if (command.instance !== instance || Math.abs(now - command.issuedAt) > 30_000) return reject(401);
      for (const [id, expiry] of seen) if (expiry < now) seen.delete(id);
      if (seen.has(command.request)) return reject(409);
      if (seen.size >= 512) return reject(503);
      // Keep future-dated requests until their entire validity window has expired.
      seen.set(command.request, command.issuedAt + 30_000);
      if (closing) return reject(503);
      if (command.action === 'cancel') cancellationEpoch++;
      const epoch = cancellationEpoch;
      let state: { state: HandoverControlReply['state'] };
      try {
        if (command.action === 'shutdown' && (!service.prepareShutdown || !service.commitShutdown))
          throw Error('Supervisor shutdown is unavailable');
        const operation = command.action === 'prepare' ? service.prepareHandover(command.id)
          : command.action === 'cancel' ? service.cancelHandover(command.id) : service.prepareShutdown!(command.id);
        state = operations.get(operation) ?? { state: 'pending' };
        if (!operations.has(operation)) {
          operations.set(operation, state);
          void operation.then(() => { state.state = success[command.action]; },
            () => { state.state = 'failed'; });
        }
      } catch { state = { state: 'failed' }; }
      // Never hold an HTTP request for an AI turn. Repeated commands consult the
      // service again, so cancellation invalidates an earlier prepared result.
      await nextTurn();
      if (closing) return reject(503);
      // A concurrent cancellation may have resumed the runtime while this reply
      // was yielding. Force a fresh service check instead of returning old success.
      const outcome = state.state === 'prepared' && epoch !== cancellationEpoch ? 'pending' : state.state;
      const reply = JSON.stringify({ ...command, state: outcome });
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(signatureHeader, signature(key, 'reply', reply));
      if (outcome === 'stopping') {
        // This acknowledges an accepted stop, never actual process exit. Commit
        // also on disconnect after acceptance; a lost reply cannot resume work.
        let committed = false;
        const commit = () => {
          if (committed) return;
          committed = true;
          try { service.commitShutdown!(command.id); }
          catch { console.error('[updater] Prepared supervisor shutdown could not start'); }
        };
        res.once('finish', commit); res.once('close', commit);
        if (res.destroyed) commit();
      }
      res.end(reply);
    })().catch(() => { if (!res.destroyed && !res.headersSent) reject(400); else res.destroy(); });
  });
  server.maxConnections = 16;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing local control address');
  let closed: Promise<void> | undefined;
  return {
    descriptor: { protocol: 1, port: address.port, instance, key } as HandoverControlDescriptor,
    close() {
      if (!closed) {
        closing = true;
        closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        server.closeAllConnections();
      }
      return closed;
    },
  };
}

/** A failed/unsigned/lost reply means unknown outcome, never permission to replace.
 * This function never retries cancellation or releases ownership implicitly. */
export async function requestHandoverControl(raw: HandoverControlDescriptor, action: Action, id: string,
  timeout = 5000): Promise<HandoverControlReply> {
  const descriptor = descriptorSchema.parse(raw);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60_000) throw new Error('Invalid control timeout');
  const command = commandSchema.parse({ protocol: 1, instance: descriptor.instance, request: randomUUID(), issuedAt: Date.now(), id, action });
  const body = JSON.stringify(command);
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: descriptor.port, path: '/handover', method: 'POST', agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
        [signatureHeader]: signature(descriptor.key, 'request', body) } }, res => {
      void (async () => {
        const body = await boundedBody(res);
        if (res.statusCode !== 200 || !authentic(descriptor.key, 'reply', body, res.headers[signatureHeader]))
          throw new Error('Unverified handover reply; outcome is unknown');
        const reply = replySchema.parse(JSON.parse(body));
        for (const field of ['protocol', 'instance', 'request', 'issuedAt', 'id', 'action'] as const)
          if (reply[field] !== command[field]) throw new Error('Mismatched handover reply; outcome is unknown');
        if (reply.state !== 'pending' && reply.state !== 'failed' && reply.state !== success[action])
          throw new Error('Unexpected handover reply; outcome is unknown');
        resolve(reply);
      })().catch(reject).finally(() => clearTimeout(timer));
    });
    const timer = setTimeout(() => req.destroy(new Error('Handover request timed out; outcome is unknown')), timeout);
    req.once('error', error => { clearTimeout(timer); reject(error); });
    req.end(body);
  });
}

/** Poll with fresh request challenges. The same handover UUID must be retained by
 * the caller after any failure; a deadline does not restore daemon admission. */
export async function waitForHandover(raw: HandoverControlDescriptor, action: Action, id: string,
  timeout = 60_000): Promise<void> {
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 24 * 60 * 60_000) throw new Error('Invalid handover deadline');
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await requestHandoverControl(raw, action, id, Math.max(1, Math.min(5000, deadline - Date.now())));
    if (result.state === 'failed') throw new Error('Handover operation failed; inspect the supervisor before retrying');
    if (result.state !== 'pending') return;
    await delay(Math.min(1000, Math.max(0, deadline - Date.now())));
  }
  throw new Error('Handover deadline expired; outcome is unknown');
}
