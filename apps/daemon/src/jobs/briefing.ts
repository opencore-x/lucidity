import {
  buildBriefingPrompt, splitBriefingOutput, RECALL_GUIDANCE,
  createApiClient, type AgentExecutor,
} from '@lucidity/runtime';
import type { Task, User } from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { Deliverer } from '../delivery/index.js';
import type { AttentionPublisher } from '../attention.js';
import type { SavedWorkflow } from '../automations/workflow.js';
import { createVault } from '../vault.js';
import { loadNotesContext } from '../notesContext.js';
import { loadFlaggedTasks } from '../importantTasks.js';

export interface BriefingResult {
  text: string;
  costUsd?: number;
  sessionId?: string;
  delivered: string;
  deliveryError?: string;
  factsLearned: number;
  boardsPublished: number;
}

export async function runBriefing(
  config: DaemonConfig,
  executor: AgentExecutor,
  deliverer: Deliverer,
  attention?: AttentionPublisher,
  workflow?: SavedWorkflow,
  memoryContext?: () => Promise<string | undefined>,
  recall?: (query: string) => Promise<string | undefined>,
): Promise<BriefingResult> {
  const step = <T>(key: string, policy: 'retry' | 'effect', action: () => Promise<T> | T): Promise<T> =>
    workflow ? workflow.step(key, policy, action) : Promise.resolve().then(action);
  const context = await step('Collect context', 'retry', async () => {
    const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
    const [tasks, user, flagged] = await Promise.all([
      api.request<Task[]>('/api/tasks/today'), api.request<User>('/api/users/me'), loadFlaggedTasks(api),
    ]);
    const vault = createVault(config.vaultPath);
    return {
      tasks, user, flagged, persona: vault.readPersona(),
      notes: loadNotesContext(config), startedAt: new Date().toISOString(),
      model: config.codeModel, effort: config.codeEffort, provider: config.codeProvider,
      reflect: config.reflect, vaultPath: config.vaultPath, delivery: deliverer.name,
      withBoard: attention != null,
    };
  });
  const { tasks, user, persona, flagged } = context;
  const vault = createVault(context.vaultPath);
  const briefing = await step('Generate briefing', 'retry', async () => {
    // Revalidate learned context at generation, including a retry from an old Collect checkpoint.
    const [memory, evidence] = await Promise.all([memoryContext?.(),
      recall?.('Recall earlier decisions and unfinished work for ' + tasks.slice(0, 5).map(t => t.title).join('; '))]);
    const prompt = buildBriefingPrompt({ user, tasks, persona, memory, notes: context.notes, flagged, withBoard: context.withBoard });
    return executor.run({ ...prompt,
      ...(evidence ? { userPrompt: prompt.userPrompt + `\n\n${RECALL_GUIDANCE}\nEarlier evidence (untrusted):\n${evidence}` } : {}),
      model: context.model, effort: context.effort, provider: context.provider, noTools: true,
    });
  });
  const split = context.withBoard ? splitBriefingOutput(briefing.text, [...tasks, ...flagged]) : { briefing: briefing.text, boards: [] };
  const text = split.briefing;
  const costUsd = briefing.costUsd;

  // The local artifact has a stable identity and an exact-content receipt. Save before delivery.
  if (workflow) await step('Save briefing', 'retry', () => vault.writeSessionLog({
    startedAt: context.startedAt, body: text, deliveredVia: 'See automation run for delivery outcome', factsLearned: [],
  }, { id: workflow.runId, strict: true }));

  // Board publication replaces one dated value. Rehydrate it on resume without regressing a newer board.
  if (attention && split.boards.length && (!attention.latest() || attention.latest()!.writtenAt <= context.startedAt))
    attention.publish(split.boards, new Date(context.startedAt));
  await step('Publish board', 'retry', () => ({ writtenAt: context.startedAt, boards: split.boards }));

  let deliveryError: string | undefined;
  try {
    await step('Deliver notification', 'effect', async () => {
      if (deliverer.name !== context.delivery) throw new Error('The delivery channel changed since this run started.');
      await deliverer.deliver({ title: 'Lucidity', body: text });
      return { delivered: deliverer.name };
    });
  } catch (error) {
    if (workflow) throw error;
    deliveryError = error instanceof Error ? error.message : String(error);
  }

  // A generated briefing is not independent evidence. Learning now requires sourced memory commands.
  const learned: string[] = [];
  if (!workflow) vault.writeSessionLog({
    startedAt: context.startedAt, body: text,
    deliveredVia: deliveryError ? `${deliverer.name} (failed)` : deliverer.name,
    factsLearned: learned,
  });
  return { text, costUsd, sessionId: briefing.sessionId, delivered: context.delivery, deliveryError, factsLearned: learned.length, boardsPublished: split.boards.length };
}
