/** Known provider-specific MCP hosts. Multi-provider hosts must supply agent_provider. */
export function commentProvider(clientName?: string): 'claude' | 'codex' | undefined {
  const name = clientName?.toLowerCase().replace(/[ _]/g, '-');
  if (name && ['codex', 'codex-mcp-client'].includes(name)) return 'codex';
  if (name && ['claude', 'claude-code', 'claude-ai', 'claude-desktop'].includes(name)) {
    return 'claude';
  }
  return undefined;
}
