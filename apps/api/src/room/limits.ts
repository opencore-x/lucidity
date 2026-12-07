import { BlockList, isIP } from 'node:net';
import type { Context } from 'hono';
import type { WSContext } from 'hono/ws';
import type { WebSocket, WebSocketServer } from 'ws';
import { FILE_MAX_BYTES, FILE_MAX_COUNT } from '@lucidity/shared';
import { createError } from '../lib/errors.js';

/**
 * The largest frame the shared schemas allow is a `code` turn, or the queued draft handed back
 * for editing, with every attachment slot holding an inline document. Everything else that
 * travels inline (photos, audio, upload chunks) is far smaller. The headroom covers the prompt,
 * a provider handoff and the envelope, and the computer's history pages, which have no schema bound.
 */
const INLINE_DOCUMENT_BYTES = FILE_MAX_COUNT * Math.ceil(FILE_MAX_BYTES / 3) * 4;
export const ROOM_MAX_FRAME_BYTES = INLINE_DOCUMENT_BYTES + 16 * 1024 * 1024;

export function limitRelayFrames(wss: WebSocketServer): void {
  wss.options.maxPayload = ROOM_MAX_FRAME_BYTES;
  wss.on('connection', (socket) => {
    socket.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH')
        console.warn(`[room] refused a frame over ${ROOM_MAX_FRAME_BYTES} bytes`);
    });
  });
}

/** Closes with a code the client can read, and stops reading so a refused peer cannot make
 *  the relay buffer anything. */
export function refuseSocket(socket: WSContext<WebSocket>, code: number, reason: string): void {
  socket.close(code, reason);
  const raw = socket.raw;
  if (!raw) return;
  raw.pause();
  // A paused socket never reads the peer's side of the close handshake.
  setTimeout(() => raw.terminate(), 1_000).unref();
}

export interface BucketLimit {
  burst: number;
  perSecond: number;
}

/** Per process, which is enough while the relay is a single instance. A refused attempt costs
 *  nothing, so a client that keeps retrying gets in as soon as the bucket refills. */
export class TokenBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly limit: BucketLimit,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 20_000,
  ) {}

  take(key: string): boolean {
    const at = this.now();
    const saved = this.buckets.get(key);
    const tokens = saved
      ? Math.min(this.limit.burst, saved.tokens + ((at - saved.at) / 1000) * this.limit.perSecond)
      : this.limit.burst;
    const allowed = tokens >= 1;
    // Reinsert so the first key is always the least recently used.
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: allowed ? tokens - 1 : tokens, at });
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);
    return allowed;
  }

  get size(): number {
    return this.buckets.size;
  }
}

const proxies = new BlockList();
proxies.addSubnet('127.0.0.0', 8);
proxies.addSubnet('10.0.0.0', 8);
proxies.addSubnet('172.16.0.0', 12);
proxies.addSubnet('192.168.0.0', 16);
proxies.addAddress('::1', 'ipv6');
proxies.addSubnet('fc00::', 7, 'ipv6');

const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');

/** One IPv6 customer holds a whole /64, so counting single addresses would not limit anything. */
function network(address: string): string {
  if (isIP(address) !== 6) return address;
  const [head = '', tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}

/**
 * Production traffic arrives through Caddy on the same host, so the peer is private and the
 * client is the address Caddy appended to X-Forwarded-For. A public peer's header is ignored.
 * Undefined means the client cannot be told apart, and limiting it would limit everyone.
 */
export function clientNetwork(peer: string | undefined, forwardedFor: string | undefined): string | undefined {
  const direct = plain(peer ?? '');
  const family = isIP(direct);
  if (!family) return undefined;
  if (!proxies.check(direct, family === 6 ? 'ipv6' : 'ipv4')) return network(direct);
  const forwarded = plain(forwardedFor?.split(',').at(-1)?.trim() ?? '');
  return isIP(forwarded) ? network(forwarded) : undefined;
}

export interface RelayLimits {
  /** Before sign-in: bounds what one network can make the relay authenticate. */
  admitNetwork(context: Context): void;
  /** After sign-in: one bucket per account and kind of socket. */
  admitAccount(userId: string, socket: string): void;
}

// Both are far above a client flapping on a bad network (about one dial a second per device,
// two for the desktop app's first retry) and far below a connection flood.
export const NETWORK_LIMIT: BucketLimit = { burst: 600, perSecond: 10 };
export const ACCOUNT_LIMIT: BucketLimit = { burst: 120, perSecond: 3 };

export function createRelayLimits(
  options: { network?: BucketLimit; account?: BucketLimit; now?: () => number } = {},
): RelayLimits {
  const networks = new TokenBuckets(options.network ?? NETWORK_LIMIT, options.now);
  const accounts = new TokenBuckets(options.account ?? ACCOUNT_LIMIT, options.now);
  // Refused at the HTTP upgrade, not after it: every client counts an opened socket as a
  // success and would reset its backoff before reading a close code.
  const refuse = () => createError('RATE_LIMITED', 'Too many connections. Try again shortly.', 429);
  return {
    admitNetwork(context) {
      const env = context.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
      const client = clientNetwork(env?.incoming?.socket?.remoteAddress, context.req.header('x-forwarded-for'));
      if (client && !networks.take(client)) throw refuse();
    },
    admitAccount(userId, socket) {
      if (!accounts.take(`${userId}:${socket}`)) throw refuse();
    },
  };
}

export const relayLimits = createRelayLimits();
