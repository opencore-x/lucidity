import {
  buildBriefingPrompt,
  splitBriefingOutput,
  buildMemoryReflectionPrompt,
  createApiClient,
  mergeFacts,
  parseFacts,
  type AgentExecutor,
} from '@lucidity/runtime';
import type { Task, User } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { Deliverer } from '../delivery/index.js';
import type { AttentionPublisher } from '../attention.js';
import { createVault } from '../vault.js';
import { loadNotesContext } from '../notesContext.js';
import { loadFlaggedTasks } from '../importantTasks.js';

export interface BriefingResult {
  text: string;
  costUsd?: number;
  sessionId?: string;
  /** Delivery channel used. */
  delivered: string;
  /** Present if the briefing succeeded but delivery failed. */
  deliveryError?: string;
  /** Number of new durable facts learned this run. */
  factsLearned: number;
  /** How many attention boards this run produced for the phone (#320). */
  boardsPublished: number;
}

/**
 * The daily briefing pipeline:
 *   1. fetch today's tasks + profile
 *   2. read persona (SOUL.md) + durable facts (MEMORY.md) from the vault
 *   3. assemble + run the briefing
 *   4. deliver (notification) — failure is a warning, not a run failure
 *   5. reflect → merge new facts into MEMORY.md (if config.reflect)
 *   6. write a session log
 * Returns metadata for the run log. stdout transcript + run-record timing are
 * handled by the caller.
 */
export async function runBriefing(
  config: DaemonConfig,
  executor: AgentExecutor,
  deliverer: Deliverer,
  attention?: AttentionPublisher,
): Promise<BriefingResult> {
  // Stamped once, up front: the board's age should read from when this run started reading the
  // day, not from whenever the model happened to finish writing about it.
  const startedAt = new Date();
  const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
  const [tasks, user, flagged] = await Promise.all([
    api.request<Task[]>('/api/tasks/today'),
    api.request<User>('/api/users/me'),
    loadFlaggedTasks(api),
  ]);

  const vault = createVault(config.vaultPath);
  const persona = vault.readPersona();
  const facts = vault.readMemoryFacts();
  const memory = facts.length
    ? facts.map((f) => `- ${f}`).join('\n')
    : undefined;
  const notes = loadNotesContext(config);

  // 1. Briefing — and, in the same turn, the phone's attention board (#320). One model call
  //    producing both, so the two framings come from one reading of the day and can't disagree.
  const prompt = buildBriefingPrompt({
    user,
    tasks,
    persona,
    memory,
    notes,
    flagged,
    withBoard: attention != null,
  });
  const briefing = await executor.run({
    systemPrompt: prompt.systemPrompt,
    userPrompt: prompt.userPrompt,
    model: config.codeModel,
    effort: config.codeEffort,
  });
  // Everything downstream — delivery, reflection, the session log — uses the briefing half only.
  // A board that failed to parse costs us the board, never the briefing.
  const split = attention
    ? splitBriefingOutput(briefing.text, [...tasks, ...flagged])
    : { briefing: briefing.text, boards: [] };
  const text = split.briefing;
  let costUsd = briefing.costUsd;

  if (attention && split.boards.length)
    attention.publish(split.boards, startedAt);
  else if (attention)
    console.error('[briefing] no attention boards in the model output');

  // 2. Deliver
  let deliveryError: string | undefined;
  try {
    await deliverer.deliver({ title: 'Lucidity', body: text });
  } catch (err) {
    deliveryError = err instanceof Error ? err.message : String(err);
    console.error(
      `[briefing] delivery via ${deliverer.name} failed: ${deliveryError}`,
    );
  }

  // 3. Reflect → update MEMORY.md (best-effort; never fails the run)
  let learned: string[] = [];
  if (config.reflect) {
    try {
      const rp = buildMemoryReflectionPrompt({
        persona,
        user,
        tasks,
        briefing: text,
        memory,
      });
      const reflection = await executor.run({
        systemPrompt: rp.systemPrompt,
        userPrompt: rp.userPrompt,
        model: config.codeModel,
        effort: config.codeEffort,
      });
      if (reflection.costUsd != null)
        costUsd = (costUsd ?? 0) + reflection.costUsd;
      learned = parseFacts(reflection.text);
      if (learned.length) vault.writeMemoryFacts(mergeFacts(facts, learned));
    } catch (err) {
      console.error(
        `[briefing] reflection failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 4. Session log
  vault.writeSessionLog({
    startedAt: new Date().toISOString(),
    body: text,
    deliveredVia: deliveryError ? `${deliverer.name} (failed)` : deliverer.name,
    factsLearned: learned,
  });

  return {
    text,
    costUsd,
    sessionId: briefing.sessionId,
    delivered: deliverer.name,
    deliveryError,
    factsLearned: learned.length,
    boardsPublished: attention ? split.boards.length : 0,
  };
}
