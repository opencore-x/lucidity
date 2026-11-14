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
    window.addEventListener('resize', place);
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    const blur = (event: FocusEvent) => {
      if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('focusin', blur);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', blur);
    };
  }, [open]);
  return <>
    <button ref={trigger} className={`icon-button ${open ? 'active' : ''}`} aria-label="MCP connections" title="MCP connections"
      aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>
      <Plug size={16} />
    </button>
    {open && createPortal(<div ref={panel} id={id} className="composer-mcp-popover" role="dialog" aria-label={`${provider === 'codex' ? 'Codex' : 'Claude'} MCP connections`}
      style={position} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
      <McpInventory key={scope} workspaceId={workspaceId} state={inventory} />
    </div>, document.body)}
  </>;
}

function McpInventory({ workspaceId, state = { loading: true } }: { workspaceId: string; state?: McpInventoryState }) {
  const refresh = useRef<HTMLButtonElement>(null);
  function load(force = false) {
    // The workbench publishes loading, results and errors for this exact scope.
    void api.request('providerMcpStatus', { workspaceId, refresh: force }).catch(() => {});
  }
  useEffect(() => {
    refresh.current?.focus();
    void load();
  }, [workspaceId]);
  return <>
    <div className="composer-mcp-heading"><span>MCPs</span>
      <button ref={refresh} className="icon-button" aria-label="Refresh MCP connections" aria-disabled={state.loading}
        title={state.loading ? 'Refreshing MCP connections…' : 'Refresh MCP connections'}
        onClick={() => { if (!state.loading) load(true); }}><RefreshCw size={14} className={state.loading ? 'mcp-refresh-spinner' : undefined} /></button>
    </div>
    <div className="composer-mcp-content" aria-busy={state.loading}>
      {state.error && <p className="composer-mcp-empty" role="status">{state.servers ? 'Couldn’t refresh. Showing the last checked connections. ' : ''}{state.error}</p>}
      {state.loading && !state.servers ? <div className="composer-mcp-loading" role="status"><ThinkingOrb state="searching" size={160} /><span>Connecting to MCPs…</span></div>
        : !state.servers ? null
        : !state.servers.length ? <p className="composer-mcp-empty" role="status">No MCP servers found.</p>
        : <ul>{state.servers.map((server, index) => {
          const Status = server.status === 'connected' ? Check : server.status === 'pending' ? Clock3 : server.status === 'disabled' ? Minus : CircleAlert;
          return <li key={`${server.name}:${index}`}>
            <span className="composer-mcp-initial" aria-hidden="true">{server.name.slice(0, 1).toUpperCase()}</span>
            <span className="composer-mcp-name">{server.name}</span>
            <span className="composer-mcp-count">{server.status === 'connected' && server.toolCount !== undefined
              ? `${server.toolCount} ${server.toolCount === 1 ? 'tool' : 'tools'}` : labels[server.status]}</span>
            <Status className={`composer-mcp-status ${server.status}`} size={14} aria-label={labels[server.status]} />
          </li>;
        })}</ul>}
    </div>
  </>;
}
