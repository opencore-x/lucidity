import type { SecretStore } from './secretStore.js';

const TOKEN = 'claude-oauth-token', SAVED = 'claude-oauth-token-saved-at';
/** `claude setup-token` issues one-year tokens. */
export const TOKEN_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /sk-ant-[A-Za-z0-9_-]{60,}/g;

export function findToken(text: string): string | undefined { return text.match(TOKEN_PATTERN)?.at(-1); }
/** Hides whole and partly printed tokens so a half-streamed value never reaches a screen. */
export function redactTokens(text: string): string { return text.replace(/sk-ant-[A-Za-z0-9_-]*/g, '[token hidden]'); }

/** The long-lived subscription token the daemon uses when no terminal login is available. */
export class ClaudeTokenVault {
  private savedAt?: number;
  constructor(private readonly secrets: SecretStore, private readonly apply: (token: string | undefined) => void, private readonly now: () => number = Date.now) {}
  /** Reads the stored token at startup. A failure leaves the daemon on whatever login it already had. */
  async load(): Promise<void> {
    const [token, saved] = await Promise.all([this.secrets.get(TOKEN), this.secrets.get(SAVED)]);
    if (!token) return;
    this.savedAt = saved && Number.isFinite(Number(saved)) ? Number(saved) : undefined;
    this.apply(token);
  }
  async save(token: string): Promise<void> {
    await this.secrets.set(TOKEN, token);
    this.savedAt = this.now();
    await this.secrets.set(SAVED, String(this.savedAt));
    this.apply(token);
  }
  async clear(): Promise<void> {
    await this.secrets.delete(TOKEN); await this.secrets.delete(SAVED);
    this.savedAt = undefined; this.apply(undefined);
  }
  expiresAt(): number | undefined { return this.savedAt === undefined ? undefined : this.savedAt + TOKEN_LIFETIME_MS; }
}
