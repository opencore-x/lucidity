import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AgentModelOption } from '@lucidity/shared';

export interface CatalogEntry {
  models: AgentModelOption[];
  fetchedAt: number;
}

export interface CatalogSnapshot extends CatalogEntry {
  /** Older than the refresh interval, so a background refresh is due or running. */
  stale: boolean;
  /** Why the last refresh failed. The models above are still the last good copy. */
  error?: string;
}

interface CatalogOptions {
  /** JSON file that keeps the catalog across restarts. Omit for memory only. */
  file?: string;
  /** How long a copy counts as fresh. Default ten minutes. */
  freshMs?: number;
  /** Catalog aliases and capabilities are specific to the runtime that reported them. */
  runtimeVersions?: Readonly<Record<string, string>>;
  now?: () => number;
  onError?: (key: string, error: unknown) => void;
}

const FORMAT = 1;
/** A provider that just failed or timed out is left alone this long, so a broken sign-in does not spawn a query on every read. */
const RETRY_AFTER_FAILURE_MS = 30_000;

/**
 * Model lists per provider and account, served from memory at once. A provider query takes seconds
 * (the Codex app server alone took 31s), so the copy on hand is returned immediately and refreshed in
 * the background. A failed or timed-out refresh keeps the last good copy; only a key that has never
 * loaded waits for, and reports, the provider.
 */
export class ModelCatalog {
  private entries = new Map<string, CatalogEntry>();
  private errors = new Map<string, string>();
  private inflight = new Map<string, Promise<CatalogEntry>>();
  private failedAt = new Map<string, number>();
  private readonly freshMs: number;
  private readonly now: () => number;

  constructor(private options: CatalogOptions = {}) {
    this.freshMs = options.freshMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
    this.load();
  }

  private prefix(provider: string) {
    const version = this.options.runtimeVersions?.[provider];
    return version ? `${provider}@${version}:` : `${provider}:`;
  }

  key(provider: string, accountId: string) { return this.prefix(provider) + accountId; }

  /** The copy on hand without any provider call, for screens that must not wait. */
  snapshot(key: string): CatalogSnapshot | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    const error = this.errors.get(key);
    return { ...entry, models: structuredClone(entry.models), stale: this.now() - entry.fetchedAt > this.freshMs,
      ...(error ? { error } : {}) };
  }

  /** Cached models at once when there are any, refreshing behind them when they are stale. */
  async get(key: string, fetch: () => Promise<AgentModelOption[]>): Promise<AgentModelOption[]> {
    const entry = this.entries.get(key);
    if (!entry) return structuredClone((await this.refresh(key, fetch)).models);
    if (this.retryable(key) && this.now() - entry.fetchedAt > this.freshMs) void this.refresh(key, fetch).catch(() => {});
    return structuredClone(entry.models);
  }

  /** Fetch now (one provider query per key at a time) and store the result. A failure keeps the last good copy. */
  refresh(key: string, fetch: () => Promise<AgentModelOption[]>): Promise<CatalogEntry> {
    const running = this.inflight.get(key);
    if (running) return running;
    const started = (async () => {
      try {
        const models = await fetch();
        if (!models.length) throw new Error('The provider returned no models.');
        const entry = { models, fetchedAt: this.now() };
        this.entries.set(key, entry);
        this.errors.delete(key);
        this.failedAt.delete(key);
        this.save();
        return entry;
      } catch (error) {
        this.errors.set(key, error instanceof Error ? error.message : String(error));
        this.failedAt.set(key, this.now());
        this.options.onError?.(key, error);
        throw error;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, started);
    return started;
  }

  private retryable(key: string) { return this.now() - (this.failedAt.get(key) ?? -Infinity) > RETRY_AFTER_FAILURE_MS; }

  /** Start a refresh without waiting for it. Skipped while a recent failure is being left alone; failures stay in the snapshot. */
  warm(key: string, fetch: () => Promise<AgentModelOption[]>) {
    if (this.retryable(key)) void this.refresh(key, fetch).catch(() => {});
  }

  /** Drop what an account no longer owns, such as after it is removed. */
  forget(key: string) {
    if (this.entries.delete(key)) this.save();
    this.errors.delete(key);
  }

  private load() {
    if (!this.options.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.options.file, 'utf8')) as { version?: number; entries?: Record<string, CatalogEntry> };
      if (saved.version !== FORMAT || !saved.entries) return;
      for (const [key, entry] of Object.entries(saved.entries)) {
        const provider = key.split(/[@:]/, 1)[0]!;
        if (this.options.runtimeVersions?.[provider] && !key.startsWith(this.prefix(provider))) continue;
        if (Array.isArray(entry?.models) && entry.models.length && typeof entry.fetchedAt === 'number') this.entries.set(key, entry);
      }
    } catch { /* A missing or damaged file only means the first read waits for the provider. */ }
  }

  private save() {
    if (!this.options.file) return;
    try {
      mkdirSync(dirname(this.options.file), { recursive: true });
      const temporary = `${this.options.file}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify({ version: FORMAT, entries: Object.fromEntries(this.entries) }), { mode: 0o600 });
      renameSync(temporary, this.options.file);
    } catch (error) { this.options.onError?.('save', error); }
  }
}
