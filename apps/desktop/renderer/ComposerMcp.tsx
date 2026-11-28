import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plug, Check, CircleAlert, Clock3, Minus, RefreshCw } from 'lucide-react';
import type { AgentMcpServer } from '@lucidity/shared';
import { api } from './api';
import type { McpInventoryState } from '../src/mcpInventory';
import { ThinkingOrb } from './ThinkingOrb';

const labels: Record<AgentMcpServer['status'], string> = {
  connected: 'Connected', pending: 'Connecting', failed: 'Unavailable',
  'needs-auth': 'Sign-in needed', disabled: 'Disabled', unknown: 'Status unknown',
};

export function ComposerMcp({ workspaceId, provider, scope, inventory }: { workspaceId: string; provider: string; scope?: string; inventory?: McpInventoryState }) {
  const [open, setOpen] = useState(false);
  const initialLoading = open && (!inventory || (inventory.loading && !inventory.servers));
  const showPanel = open && !initialLoading;
  useEffect(() => {
    if (open) void api.request('providerMcpStatus', { workspaceId }).catch(() => {});
  }, [open, workspaceId, scope]);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [position, setPosition] = useState({ left: 12, bottom: 60, width: 320, maxHeight: 400 });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 24);
      setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        bottom: window.innerHeight - rect.top + 8, width, maxHeight: Math.max(80, Math.min(400, rect.top - 20)) });
    };
    place();
    if (showPanel) panel.current?.focus();
    window.addEventListener('resize', place);
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    const blur = (event: FocusEvent) => {
      if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('focusin', blur);
    const escape = (event: KeyboardEvent) => {
      if (!showPanel && event.key === 'Escape') {
        event.preventDefault(); setOpen(false); trigger.current?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', blur);
      document.removeEventListener('keydown', escape);
    };
  }, [open, showPanel]);
  return <>
    <button ref={trigger} className={`icon-button composer-mcp-trigger ${open ? 'active' : ''}`} aria-label="MCP connections" title={initialLoading ? 'Checking MCP connections…' : 'MCP connections'}
      aria-busy={initialLoading} aria-expanded={showPanel} aria-controls={showPanel ? id : undefined} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>
      {initialLoading ? <ThinkingOrb state="searching" size={20} /> : <Plug size={16} />}
    </button>
    {showPanel && createPortal(<div ref={panel} id={id} className="composer-mcp-popover" role="dialog" tabIndex={-1} aria-label={`${provider === 'codex' ? 'Codex' : 'Claude'} MCP connections`}
      style={position} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
      <McpInventory key={scope} workspaceId={workspaceId} state={inventory} />
    </div>, document.body)}
  </>;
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
