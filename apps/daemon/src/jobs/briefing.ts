import {
  buildBriefingPrompt, splitBriefingOutput, buildMemoryReflectionPrompt,
  createApiClient, mergeFacts, parseFacts, type AgentExecutor,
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
): Promise<BriefingResult> {
  const step = <T>(key: string, policy: 'retry' | 'effect', action: () => Promise<T> | T): Promise<T> =>
    workflow ? workflow.step(key, policy, action) : Promise.resolve().then(action);
  const context = await step('Collect context', 'retry', async () => {
    const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
    const [tasks, user, flagged] = await Promise.all([
      api.request<Task[]>('/api/tasks/today'), api.request<User>('/api/users/me'), loadFlaggedTasks(api),
    ]);
    const vault = createVault(config.vaultPath);
    const facts = vault.readMemoryFacts();
    return {
      tasks, user, flagged, persona: vault.readPersona(),
      memory: facts.length ? facts.map((f) => `- ${f}`).join('\n') : undefined,
      notes: loadNotesContext(config), startedAt: new Date().toISOString(),
      model: config.codeModel, effort: config.codeEffort, provider: config.codeProvider,
      reflect: config.reflect, vaultPath: config.vaultPath, delivery: deliverer.name,
      withBoard: attention != null,
    };
  });
  const { tasks, user, persona, memory, flagged } = context;
  const vault = createVault(context.vaultPath);
  const briefing = await step('Generate briefing', 'retry', () => executor.run({
    ...buildBriefingPrompt({ user, tasks, persona, memory, notes: context.notes, flagged, withBoard: context.withBoard }),
    model: context.model, effort: context.effort, provider: context.provider, noTools: true,
  }));
  const split = context.withBoard ? splitBriefingOutput(briefing.text, [...tasks, ...flagged]) : { briefing: briefing.text, boards: [] };
  const text = split.briefing;
  let costUsd = briefing.costUsd;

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

  let learned: string[] = [];
  if (context.reflect) {
    try {
      const reflection = await step('Reflect', 'retry', () => executor.run({
        ...buildMemoryReflectionPrompt({ persona, user, tasks, briefing: text, memory }),
        model: context.model, effort: context.effort, provider: context.provider, noTools: true,
      }));
      if (reflection.costUsd != null) costUsd = (costUsd ?? 0) + reflection.costUsd;
      learned = parseFacts(reflection.text);
      await step('Update memory', 'effect', () => {
        // Read and merge synchronously at commit time, never reuse the initial facts snapshot.
        if (learned.length) vault.writeMemoryFacts(mergeFacts(vault.readMemoryFacts(!!workflow), learned), !!workflow);
        return { factsLearned: learned.length };
      });
    } catch (error) {
      if (workflow) throw error;
      console.error(`[briefing] reflection failed: ${String(error)}`);
    }
  }
  if (!workflow) vault.writeSessionLog({
    startedAt: context.startedAt, body: text,
    deliveredVia: deliveryError ? `${deliverer.name} (failed)` : deliverer.name,
    factsLearned: learned,
  });
  return { text, costUsd, sessionId: briefing.sessionId, delivered: context.delivery, deliveryError, factsLearned: learned.length, boardsPublished: split.boards.length };
}
