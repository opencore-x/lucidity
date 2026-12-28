import { CONVERSATION_OCCURRENCE_SEARCH, SAME_HOST_MAIN_FEATURE } from '@lucidity/shared';
import { effectiveModelLoadouts, legacyModelFields } from '../models/loadouts.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import {
  COMPUTER_PROTOCOL,
  type ComputerRuntime,
  type ProviderHealth,
} from '@lucidity/shared';
import type { RoomClientOptions } from './client.js';
import { listAllowlist } from '../coding/discover.js';

/** Installation identity survives process restarts and never contains a hardware identifier. */
export function computerId(
  path = join(homedir(), '.lucidity', 'computer-id'),
): string {
  try {
    const value = readFileSync(path, 'utf8').trim();
    if (/^[a-f0-9-]{36}$/.test(value)) return value;
  } catch {
    /* first run */
  }
  mkdirSync(dirname(path), { recursive: true });
  const id = randomUUID();
  try {
    writeFileSync(path, id, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      const value = readFileSync(path, 'utf8').trim();
      if (/^[a-f0-9-]{36}$/.test(value)) return value;
    }
    throw error;
  }
  return id;
}
const unknown: ProviderHealth = { auth: 'unknown', allowance: 'unknown' };
export function computerRuntime(opts: RoomClientOptions): ComputerRuntime {
  const routing = opts.modelLoadouts ? legacyModelFields(effectiveModelLoadouts(opts.config)) : opts.config;
  return {
    protocol: COMPUTER_PROTOCOL,
    ...(opts.updateReadiness?.version ? { appVersion: opts.updateReadiness.version } : {}),
    ...(opts.updateReadiness?.managed ? { managedUpdates: 1 as const } : {}),
    features: [
      'ask',
      ...(opts.attachments ? ['file-upload', 'image-uploads', 'chat-attachments', 'attachment-peer'] : []),
      ...(opts.codeHandler && opts.videos?.available ? ['video-upload'] : []),
      'project-plan',
      'day-plan',
      'briefing',
      'journal',
      'repos',
      'prs',
      'pull',
      'cancel',
      'turn-queue',
      'ask-models',
      'queue-control',
      'queue-reorder',
      'queue-draft',
      'queue-status',
      'queue-pause',
      'queue-batch',
      'repository-requests',
      'repository-request-images',
      'durable-delivery',
      'provider-handoff',
      'provider-fallback',
      ...(opts.modelLoadouts ? ['model-loadouts'] : []),
      'incident',
      'voice-diag',
      ...(opts.speech?.view().available ? ['transcribe'] : []),
      ...(opts.speech ? ['voice-capture', 'voice-capture-status'] : []),
      ...(opts.models ? ['models'] : []),
      ...(opts.providerAccounts ? ['provider-accounts'] : []),
      ...(opts.accountUsage ? ['account-usage'] : []),
      ...(opts.usage ? ['usage'] : []),
      ...(opts.commands ? ['commands'] : []),
      ...(opts.mcpStatus ? ['mcp-status'] : []),
      ...(opts.controls ? ['permission', 'steer', 'steer-images', 'steer-unavailable-receipt'] : []),
      ...(opts.codeHandler ? ['code', 'file-attachments', 'pasted-text-previews', 'coding-activity', SAME_HOST_MAIN_FEATURE] : []),
      ...(opts.progressChecks ? ['progress-check'] : []),
      ...(opts.workspaces && opts.codeHandler ? ['message-replies'] : []),
      ...(opts.workspaces ? ['workspaces', 'checkout-history', 'conversation-search', CONVERSATION_OCCURRENCE_SEARCH, 'repo-settings', 'worktree-delete', 'workspace-models', 'worktree-roles', 'desktop-navigation'] : []),
      ...(opts.workspaceIO ? ['workspace-io', 'workspace-folders', 'image-preview', 'shell-commands', 'shell-receipts'] : []),
      ...(opts.recallService ? ['recall'] : []),
      ...(opts.cloneHandler ? ['clone'] : []),
      ...(opts.cloneRepository ? ['clone-repository'] : []),
      ...(opts.attention ? ['attention'] : []),
      ...(opts.getConfig ? ['getConfig'] : []),
      ...(opts.automations ? ['getAutomations', 'automation'] : []),
      ...(opts.setConfig ? ['setConfig'] : []),
    ],
    permissions: [
      ...(listAllowlist(opts.config).length ? ['coding'] : []),
      ...(opts.config.workspaceRoot ? ['clone'] : []),
      ...(opts.config.capabilities.tasks ? ['tasks'] : []),
      ...(opts.config.capabilities.memory ? ['memory'] : []),
    ],
    defaults: {
      chat: routing.chatProvider ?? 'claude',
      code: routing.codeProvider ?? 'claude',
    },
    providers: opts.providerHealth?.() ?? { claude: unknown, codex: unknown },
  };
}
