import { z } from 'zod';
import { WORKSPACE_IO_READ_ACTIONS } from './workspaceIO.js';

export const DEVICE_IDLE_MS = 30_000;
export const DeviceActivitySchema = z.object({
  type: z.literal('client_activity'),
  state: z.enum(['foreground', 'background', 'input']),
});
export type DeviceActivity = z.infer<typeof DeviceActivitySchema>['state'];

const reads = new Set(['pull', 'getConfig', 'getAutomations', 'models', 'usage', 'account-usage', 'commands', 'mcp-status', 'repos', 'prs', 'journal', 'progress-check', 'attachment-read', 'attachment-peer', 'attachment-session']);
const workspaceReads = new Set(['list', 'history', 'settings', 'model-settings', 'overview-source', 'message-source', 'message-image', 'pasted-text', 'delivery-status', 'conversation-search']);

/** Reads and navigation never claim attention, including opening saved history. */
export function passiveRoomRequest(request: unknown): boolean {
  if (!request || typeof request !== 'object') return false;
  const { kind, command } = request as { kind?: string; command?: { action?: string; operation?: { action?: string } } };
  if (reads.has(kind ?? '')) return true;
  if (kind === 'provider-accounts') return command?.action === 'list';
  if (kind === 'workspaces') return workspaceReads.has(command?.action ?? '');
  return kind === 'workspace-io' && WORKSPACE_IO_READ_ACTIONS.has(command?.operation?.action ?? '');
}

/** A request is wrapped only after the relay advertises support. Never persist or
 * replay this envelope: its computer and revision belong to the live connection. */
export function interactiveRoomRequest(request: unknown, presence: {
  automaticControl?: 1; controlRevision?: number; computer?: { id: string } | null;
} | null): unknown {
  if (!presence?.automaticControl || !presence.computer || passiveRoomRequest(request)) return request;
  const { kind, command } = request as { kind?: string; command?: { action?: string } };
  // Diagnostics and one-time cache migration may run during passive refresh.
  const background = kind === 'incident' || kind === 'voice-diag-report' ||
    (kind === 'workspaces' && command?.action === 'import');
  return { type: 'client_command', computerId: presence.computer.id,
    revision: presence.controlRevision, ...(background ? { claimAttention: false } : {}), request };
}
