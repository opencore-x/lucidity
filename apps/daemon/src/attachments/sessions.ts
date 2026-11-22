import { randomBytes } from 'node:crypto';

/**
 * Short-lived proofs for the loopback attachment routes. A device can only ask for one over the
 * relay, and the relay only delivers this account's devices to this daemon, so holding a token
 * proves the account without the device ever seeing the pairing key.
 */
export class AttachmentSessions {
  private readonly tokens = new Map<string, number>();
  constructor(private readonly ttlMs = 60 * 60_000, private readonly now: () => number = Date.now, private readonly limit = 64) {}

  mint(): { token: string; expiresAt: string } {
    this.purge();
    while (this.tokens.size >= this.limit) {
      const oldest = this.tokens.keys().next().value;
      if (oldest === undefined) break;
      this.tokens.delete(oldest);
    }
    const token = randomBytes(32).toString('hex');
    const expires = this.now() + this.ttlMs;
    this.tokens.set(token, expires);
    return { token, expiresAt: new Date(expires).toISOString() };
  }

  verify(token: unknown): boolean {
    this.purge();
    return typeof token === 'string' && this.tokens.has(token);
  }

  private purge(): void {
    const now = this.now();
    for (const [token, expires] of this.tokens) if (expires <= now) this.tokens.delete(token);
  }
}
