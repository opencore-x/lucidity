import {
  buildWeeklyReviewPrompt,
  createApiClient,
  loadJournalContext,
  type AgentExecutor,
  type ApiClient,
  type WeeklyReviewStats,
} from '@lucidity/runtime';
import { privateJournalBackend } from '@lucidity/notes';
import type { GoalsSnapshot, Task, User } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { Deliverer } from '../delivery/index.js';
import { createVault } from '../vault.js';
import { loadNotesContext } from '../notesContext.js';
import type { JobResult } from './runner.js';

/** About 3k tokens, shared across the week's days. */
const JOURNAL_CHARS = 12_000;

/** The past seven local days of the journal, or undefined. Never fails the review. */
async function loadWeekJournal(
  config: DaemonConfig,
  api: ApiClient,
): Promise<string | undefined> {
  try {
    const since = new Intl.DateTimeFormat('en-CA', {
      timeZone: config.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(Date.now() - 6 * 24 * 60 * 60 * 1000);
    // Same storage choice as chat: a private vault never falls back to hosted content.
    const backend = await privateJournalBackend(
      (path) => api.request(path),
      config.notesPath,
    );
    const digest = await loadJournalContext(api, {
      backend,
      since,
      days: 8,
      maxChars: JOURNAL_CHARS,
      everyDay: true,
    });
    return digest?.text;
  } catch {
    // Journal errors can carry private paths.
    console.error(
      '[weekly-review] writing without the journal; check the connected vault.',
    );
    return undefined;
  }
}

/**
 * The weekly-review job: fetches this week's tasks + aggregate stats + profile,
 * reads the past week's journal and vault persona/memory, builds the review,
 * runs the executor, delivers a notification, and writes a session log. (No
 * reflection step, that belongs to the daily briefing.)
 */
export async function runWeeklyReview(
  config: DaemonConfig,
  executor: AgentExecutor,
  deliverer: Deliverer,
  memoryContext?: () => Promise<string | undefined>,
): Promise<JobResult> {
  const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
  const [tasks, stats, user, goals] = await Promise.all([
    api.request<Task[]>('/api/tasks/week'),
    api.request<WeeklyReviewStats>('/api/tasks/stats'),
    api.request<User>('/api/users/me'),
    api.request<GoalsSnapshot>('/api/goals').catch(() => null),
  ]);

  const vault = createVault(config.vaultPath);
  const persona = vault.readPersona();
  const memory = memoryContext ? await memoryContext() : undefined;
  const notes = loadNotesContext(config);
  const journal = await loadWeekJournal(config, api);

  const { systemPrompt, userPrompt } = buildWeeklyReviewPrompt({
    user,
    tasks,
    stats,
    persona,
    memory,
    notes,
    journal,
  });
  const result = await executor.run({
    systemPrompt,
    userPrompt: userPrompt + (goals ? '\n\nActive goals and dated observations (missing checks are not inactivity):\n' + JSON.stringify(goals.goals.filter((item) => item.goal.status === 'active').map(({ goal, checks }) => ({ goal, checks: checks.slice(0, 8) }))) : ''),
    model: config.codeModel,
    effort: config.codeEffort,
    // Everything it may use is already in the prompt, which holds personal text.
    noTools: true,
  });
  const text = result.text;

  let deliveryError: string | undefined;
  try {
    await deliverer.deliver({ title: 'Lucidity', body: text });
  } catch (err) {
    deliveryError = err instanceof Error ? err.message : String(err);
    console.error(
      `[weekly-review] delivery via ${deliverer.name} failed: ${deliveryError}`,
    );
  }

  vault.writeSessionLog({
    startedAt: new Date().toISOString(),
    kind: 'weekly-review',
    body: text,
    deliveredVia: deliveryError ? `${deliverer.name} (failed)` : deliverer.name,
    factsLearned: [],
  });

  return {
    text,
    costUsd: result.costUsd,
    sessionId: result.sessionId,
    delivered: deliverer.name,
    deliveryError,
  };
}
