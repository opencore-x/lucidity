const READ_KINDS = new Set([
  'pull', 'getConfig', 'getAutomations', 'models', 'usage', 'commands',
  'repos', 'prs', 'journal',
]);
const READ_WORKSPACE_ACTIONS = new Set([
  'list', 'history', 'settings', 'model-settings', 'overview-source',
]);

/** Observing a workspace must not start setup, inference or a Git operation. */
export function observerMaySend(request: unknown): boolean {
  if (!request || typeof request !== 'object') return false;
  const { kind, command } = request as { kind?: unknown; command?: unknown };
  if (typeof kind !== 'string') return false;
  if (READ_KINDS.has(kind)) return true;
  if (kind !== 'workspaces' || !command || typeof command !== 'object') return false;
  const { action } = command as { action?: unknown };
  return typeof action === 'string' && READ_WORKSPACE_ACTIONS.has(action);
}
