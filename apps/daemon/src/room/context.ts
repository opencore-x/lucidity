import { createApiClient, loadJournalContext } from '@lucidity/runtime';
import { privateJournalBackend } from '@lucidity/notes';
import type { Task, User } from '@lucidity/shared';
import type { DaemonConfig, EffortLevel } from '../config.js';
import type { Vault } from '../vault.js';
import { loadNotesContext } from '../notesContext.js';
import { loadFlaggedTasks } from '../importantTasks.js';

/**
 * Per-request context gatherers for the room client. The harness bakes in the
 * persona at construction; everything else (who the user is, durable memory, a
 * recent-notes and journal digests, a task snapshot) is assembled here per turn, mirroring
 * the chat server's turn-1 build and the briefing job. All API reads are
 * best-effort: offline → Lucid still answers, just with less context.
 */

export interface AskContext {
  recall?: string;
  user: Pick<User, 'name'>;
  memory?: string;
  notes?: string;
  journal?: string;
  context?: string;
  /** The Chat pair — Ask Lucid + voice run on the latency-tuned model, not the daemon's
   *  batch default. Spread straight onto the harness AskInput by the room ask handler. */
  model: string;
  effort: EffortLevel;
}

export interface BriefingContext {
  user: Pick<User, 'name' | 'email'>;
  tasks: Task[];
  /** Flagged-important tasks, hierarchy-independent (#320). See loadFlaggedTasks. */
  flagged: Task[];
  memory?: string;
  notes?: string;
}

function memoryFrom(vault: Vault): string | undefined {
  const facts = vault.readMemoryFacts();
  return facts.length ? facts.map((f) => `- ${f}`).join('\n') : undefined;
}

export async function loadAskContext(
  config: DaemonConfig,
  vault: Vault,
  query?: string,
  recall?: (query: string) => Promise<string | undefined>,
  memoryContext?: (query?: string) => Promise<string | undefined>,
): Promise<AskContext> {
  const memory = config.capabilities?.memory ? (memoryContext ? await memoryContext(query).catch(() => undefined) : memoryFrom(vault)) : undefined;
  const notes = loadNotesContext(config);
  let name = '';
  let context: string | undefined;
  let journal: string | undefined;
  try {
    const api = createApiClient({
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
    });
    const [tasks, user, journalDigest] = await Promise.all([
      api.request<Task[]>('/api/tasks/today').catch(() => [] as Task[]),
      api.request<User>('/api/users/me'),
      privateJournalBackend((path) => api.request(path), config.notesPath)
        .then((backend) => loadJournalContext(api, { query, backend }))
        .catch(() => undefined),
    ]);
    name = user.name ?? '';
    journal = journalDigest?.text;
    const titles = tasks.map((t) => t.title).filter(Boolean);
    if (titles.length) context = `Today/overdue tasks: ${titles.join('; ')}`;
  } catch {
    // Offline / API down → answer without live task context.
  }
  return {
    user: { name },
    memory,
    notes,
    journal,
    context,
    recall: query && config.capabilities?.memory ? await recall?.(query) : undefined,
    model: config.chatModel,
    effort: config.chatEffort,
  };
}

export async function loadBriefingContext(
  config: DaemonConfig,
  vault: Vault,
  memoryContext?: () => Promise<string | undefined>,
): Promise<BriefingContext> {
  const memory = config.capabilities?.memory ? (memoryContext ? await memoryContext().catch(() => undefined) : memoryFrom(vault)) : undefined;
  const notes = loadNotesContext(config);
  let user: Pick<User, 'name' | 'email'> = { name: '', email: '' };
  let tasks: Task[] = [];
  let flagged: Task[] = [];
  try {
    const api = createApiClient({
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
    });
    const [todayTasks, me, flaggedTasks] = await Promise.all([
      api.request<Task[]>('/api/tasks/today'),
      api.request<User>('/api/users/me'),
      loadFlaggedTasks(api),
    ]);
    tasks = todayTasks;
    flagged = flaggedTasks;
    user = { name: me.name ?? '', email: me.email ?? '' };
  } catch {
    // Offline / API down → briefing still generates, just with no live tasks.
  }
  return { user, tasks, flagged, memory, notes };
}
