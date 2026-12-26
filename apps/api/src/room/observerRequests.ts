const READ_KINDS = new Set([
  'pull', 'getConfig', 'getAutomations', 'models', 'usage', 'account-usage', 'commands', 'mcp-status',
  'repos', 'prs', 'journal', 'progress-check', 'attachment-read', 'attachment-peer', 'attachment-session',
]);
const READ_WORKSPACE_ACTIONS = new Set([
  'list', 'history', 'settings', 'model-settings', 'overview-source', 'message-source', 'message-image', 'pasted-text', 'delivery-status', 'conversation-search',
]);

/** Observing a workspace must not start setup, inference or a Git operation. */
export function observerMaySend(request: unknown): boolean {
  if (!request || typeof request !== 'object') return false;
  const { kind, command } = request as { kind?: unknown; command?: unknown };
  if (typeof kind !== 'string') return false;
  if (READ_KINDS.has(kind)) return true;
  if (kind === 'provider-accounts') return !!command && typeof command === 'object' && (command as { action?: unknown }).action === 'list';
  if (kind === 'workspace-io' && command && typeof command === 'object') {
    const { operation } = command as { operation?: { action?: unknown } };
    return typeof operation?.action === 'string' && WORKSPACE_IO_READ_ACTIONS.has(operation.action);
  }
  if (kind !== 'workspaces' || !command || typeof command !== 'object') return false;
  const { action } = command as { action?: unknown };
  return typeof action === 'string' && READ_WORKSPACE_ACTIONS.has(action);
}
import { WORKSPACE_IO_READ_ACTIONS } from '@lucidity/shared';
