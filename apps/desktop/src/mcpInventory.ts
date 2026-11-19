import type { AgentMcpServer } from '@lucidity/shared';
import { errorText } from './errorText.js';

export interface McpInventoryState {
  loading: boolean;
  servers?: AgentMcpServer[];
  updatedAt?: number;
  error?: string;
}

export class McpInventoryCache {
  revision = 0;
  private entries = new Map<string, { state: McpInventoryState; pending?: Promise<AgentMcpServer[]> }>();
  constructor(private readonly changed: () => void, private readonly now = Date.now) {}
  get(key: string) { return this.entries.get(key)?.state; }
  clear() { this.entries.clear(); this.revision++; }
  load(key: string, fetch: () => Promise<AgentMcpServer[]>, force = false): Promise<AgentMcpServer[]> {
    const previous = this.entries.get(key);
    if (previous?.pending) return previous.pending;
    if (!force && previous?.state.servers && !previous.state.error && this.now() - previous.state.updatedAt! < 30_000)
      return Promise.resolve(previous.state.servers);
    const entry: { state: McpInventoryState; pending?: Promise<AgentMcpServer[]> } = {
      state: { ...previous?.state, loading: true, error: undefined },
    };
    this.entries.set(key, entry);
    // Bound retained scopes when sessions or workspaces change repeatedly.
    if (this.entries.size > 100) this.entries.delete(this.entries.keys().next().value!);
    const current = () => this.entries.get(key) === entry;
    entry.pending = Promise.resolve().then(fetch).then(servers => {
      if (current()) entry.state = { loading: false, servers, updatedAt: this.now(), error: undefined };
      return servers;
    }, error => {
      if (current()) entry.state = { ...entry.state, loading: false, error: errorText(error) };
      throw error;
    }).finally(() => {
      entry.pending = undefined;
      if (current()) this.changed();
    });
    this.changed();
    return entry.pending;
  }
}
