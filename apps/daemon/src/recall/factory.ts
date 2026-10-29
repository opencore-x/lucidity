import { createApiClient } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import type { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { listAllowlist } from '../coding/discover.js';
import { ConversationRecall } from './conversations.js';
import { ProjectRecall } from './projects.js';
import { PersonalRecall } from './personal.js';
import { RecallService } from './service.js';

export function createPrivateRecall(config: DaemonConfig, store: RuntimeStore,
  workspaces = new WorkspaceRegistry(store, () => listAllowlist(config)), computer?: string) {
  const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
  // Bound each live read, including memory evidence checks. Offline services must not stall a chat indefinitely.
  const request = <T>(path: string) => api.request<T>(path, { signal: AbortSignal.timeout(4000) });
  const recall = new RecallService(new ConversationRecall(store, workspaces, () => ({ apiUrl: config.apiUrl, apiKey: config.apiKey })),
    new ProjectRecall(request), new PersonalRecall(request, config.notesPath), computer);
  try { recall.enableMemory(store, config.vaultPath); }
  catch { console.warn('[memory] Structured memory is unavailable; check account pairing and local storage.'); }
  return recall;
}
