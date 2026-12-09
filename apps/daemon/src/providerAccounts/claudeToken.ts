import type { SecretStore } from './secretStore.js';

/** `claude setup-token` issues one-year tokens. */
export const TOKEN_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /sk-ant-[A-Za-z0-9_-]{60,}/g;
/** Pasted tokens can be any age and the token itself carries no expiry. */
const PASTED_TOKEN = /^sk-ant-[A-Za-z0-9_-]{20,400}$/;

export function findToken(text: string): string | undefined { return text.match(TOKEN_PATTERN)?.at(-1); }
export function isPastedToken(text: string): boolean { return PASTED_TOKEN.test(text); }
/** Hides whole and partly printed tokens so a half-streamed value never reaches a screen. */
export function redactTokens(text: string): string { return text.replace(/sk-ant-[A-Za-z0-9_-]*/g, '[token hidden]'); }

export interface TokenInfo { savedAt: number; /** Only known for tokens this computer created. */ expiresAt?: number }
type Held = { token: string; savedAt?: number; pasted: boolean };

/** Long-lived Claude subscription tokens, one per account. The first account keeps the names earlier versions used. */
export class ClaudeTokenVault {
  private held = new Map<string, Held>();
  constructor(private readonly secrets: SecretStore, private readonly apply: (id: string, token: string | undefined) => void = () => {}, private readonly now: () => number = Date.now) {}
  private names(id: string) { return id === 'current' ? ['claude-oauth-token', 'claude-oauth-token-saved-at'] as const : [`claude-token-${id}`, `claude-token-at-${id}`] as const; }
  /** Reads stored tokens at startup. A failure leaves an account on whatever login it already had. */
  async load(ids: string[]): Promise<void> {
    await Promise.all(ids.map(async id => {
      const [tokenName, savedName] = this.names(id);
      const [token, saved] = await Promise.all([this.secrets.get(tokenName), this.secrets.get(savedName)]);
      if (!token) return;
      const [at, kind] = (saved ?? '').split(':');
      this.held.set(id, { token, savedAt: at && Number.isFinite(Number(at)) ? Number(at) : undefined, pasted: kind === 'pasted' });
      this.apply(id, token);
    }));
  }
  /** Where tokens are kept, for telling the user. */
  get storage(): 'keychain' | 'file' { return this.secrets.kind ?? 'file'; }
  /** A pasted token whose creation date the user gave counts as created then, so its expiry is known. */
  async save(id: string, token: string, pasted = false, createdAt?: number): Promise<void> {
    const [tokenName, savedName] = this.names(id), savedAt = pasted && createdAt !== undefined ? Math.min(createdAt, this.now()) : this.now();
    const expiryKnown = !pasted || createdAt !== undefined;
    await this.secrets.set(tokenName, token);
    await this.secrets.set(savedName, expiryKnown ? String(savedAt) : `${savedAt}:pasted`);
    this.held.set(id, { token, savedAt, pasted: !expiryKnown });
    this.apply(id, token);
  }
  async clear(id: string): Promise<void> {
    const [tokenName, savedName] = this.names(id);
    await this.secrets.delete(tokenName); await this.secrets.delete(savedName);
    this.held.delete(id); this.apply(id, undefined);
  }
  get(id: string): string | undefined { return this.held.get(id)?.token; }
  info(id: string): TokenInfo | undefined {
    const held = this.held.get(id);
    if (!held) return undefined;
    // Tokens from before saved dates were recorded still count as held, with an unknown date.
    const savedAt = held.savedAt ?? 0;
    return { savedAt, ...(!held.pasted && held.savedAt !== undefined ? { expiresAt: held.savedAt + TOKEN_LIFETIME_MS } : {}) };
  }
}
