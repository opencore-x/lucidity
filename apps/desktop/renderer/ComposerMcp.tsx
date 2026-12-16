import { useEffect, useState } from 'react';
import { Plug, Check, CircleAlert, Clock3, Minus, RefreshCw } from 'lucide-react';
import type { AgentMcpServer } from '@lucidity/shared';
import { api } from './api';
import type { McpInventoryState } from '../src/mcpInventory';
import { ComposerPopover } from './ComposerPopover';

const labels: Record<AgentMcpServer['status'], string> = {
  connected: 'Connected', pending: 'Connecting', failed: 'Unavailable',
  'needs-auth': 'Sign-in needed', disabled: 'Disabled', unknown: 'Status unknown',
};

export function ComposerMcp({ workspaceId, provider, scope, inventory }: { workspaceId: string; provider: string; scope?: string; inventory?: McpInventoryState }) {
  const [open, setOpen] = useState(false);
  const initialLoading = open && (!inventory || (inventory.loading && !inventory.servers));
  useEffect(() => {
    if (open) void api.request('providerMcpStatus', { workspaceId }).catch(() => {});
  }, [open, workspaceId, scope]);
  return <ComposerPopover open={open} onOpenChange={setOpen} loading={initialLoading} icon={<Plug size={16} />}
    label="MCP connections" loadingLabel="Checking MCP connections…" triggerClassName="composer-mcp-trigger"
    panelClassName="composer-mcp-popover" panelLabel={`${provider === 'codex' ? 'Codex' : 'Claude'} MCP connections`}>
    <McpInventory key={scope} workspaceId={workspaceId} state={inventory} />
  </ComposerPopover>;
}

function McpInventory({ workspaceId, state = { loading: true } }: { workspaceId: string; state?: McpInventoryState }) {
  const servers = state.servers?.slice().sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected'));
  function load(force = false) {
    // The workbench publishes loading, results and errors for this exact scope.
    void api.request('providerMcpStatus', { workspaceId, refresh: force }).catch(() => {});
  }
  return <>
    <div className="composer-mcp-heading"><span>MCPs</span>
      <button className="icon-button" aria-label="Refresh MCP connections" aria-disabled={state.loading}
        title={state.loading ? 'Refreshing MCP connections…' : 'Refresh MCP connections'}
        onClick={() => { if (!state.loading) load(true); }}><RefreshCw size={14} className={state.loading ? 'mcp-refresh-spinner' : undefined} /></button>
    </div>
    <div className="composer-mcp-content" aria-busy={state.loading}>
      {state.error && <p className="composer-mcp-empty" role="status">{state.servers ? 'Couldn’t refresh. Showing the last checked connections. ' : ''}{state.error}</p>}
      {!servers ? null
        : !servers.length ? <p className="composer-mcp-empty" role="status">No MCP servers found.</p>
        : <ul>{servers.map((server, index) => {
          const Status = server.status === 'connected' ? Check : server.status === 'pending' ? Clock3 : server.status === 'disabled' ? Minus : CircleAlert;
          return <li key={`${server.name}:${index}`}>
            <span className="composer-mcp-name">{server.name}</span>
            <span className="composer-mcp-count">{server.status === 'connected' && server.toolCount !== undefined
              ? `${server.toolCount} ${server.toolCount === 1 ? 'tool' : 'tools'}` : labels[server.status]}</span>
            <Status className={`composer-mcp-status ${server.status}`} size={14} aria-label={labels[server.status]} />
          </li>;
        })}</ul>}
    </div>
  </>;
}
