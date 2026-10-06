import type { AutomationRun } from '@lucidity/shared';
import type { AutomationStore } from './store.js';

type Step = NonNullable<AutomationRun['workflow']>['steps'][number] & { value?: unknown };
interface Checkpoint { version: number; steps: Step[] }
export class WorkflowInterrupted extends Error {}

/** A small ordered-step journal. Only pure reads and tool-less generation may retry. */
export class SavedWorkflow {
  private checkpoint: Checkpoint;
  constructor(private readonly store: AutomationStore, readonly runId: string, private readonly signal?: AbortSignal) {
    this.checkpoint = store.runtime.get<Checkpoint>('workflow-steps', runId) ?? { version: 1, steps: [] };
    if (this.checkpoint.version !== 1) throw new WorkflowInterrupted('This run uses an incompatible saved workflow version. Its saved output has been retained.');
  }
  private save(step: Step) {
    this.checkpoint.steps = [...this.checkpoint.steps.filter((old) => old.key !== step.key), step];
    this.store.runtime.transaction(() => {
      this.store.runtime.set('workflow-steps', this.runId, this.checkpoint);
      const run = this.store.run(this.runId);
      this.store.saveRun({ ...run, workflow: {
        version: 1, attempts: run.workflow?.attempts ?? 1,
        possibleAdditionalCost: this.checkpoint.steps.some((s) => s.attempts > 1 && ['Generate briefing', 'Reflect'].includes(s.key)),
        steps: this.checkpoint.steps.map(({ value: _, ...progress }) => progress),
      }, ...(step.key === 'Generate briefing' && step.status === 'completed' ? { summary: (step.value as { text: string }).text, costUsd: (step.value as { costUsd?: number }).costUsd, sessionId: (step.value as { sessionId?: string }).sessionId } : {}) });
    });
  }
  async step<T>(key: string, policy: 'retry' | 'effect', action: () => Promise<T> | T): Promise<T> {
    if (this.signal?.aborted || this.store.run(this.runId).cancelRequested) throw new Error('Run stopped.');
    const old = this.checkpoint.steps.find((step) => step.key === key);
    if (old?.status === 'completed') return old.value as T;
    if (old && policy === 'effect') {
      const error = `${key} may already have happened. Review the saved output before doing it again.`;
      this.save({ ...old, status: 'uncertain', error });
      throw new WorkflowInterrupted(error);
    }
    if ((old?.attempts ?? 0) >= 3) throw new WorkflowInterrupted(`${key} reached its three-attempt recovery limit. Saved work has been retained.`);
    const started: Step = { key, status: 'running', attempts: (old?.attempts ?? 0) + 1 };
    this.save(started);
    let value: T;
    try { value = await action(); }
    catch (error) {
      this.save({ ...started, status: policy === 'effect' ? 'uncertain' : 'failed', error: error instanceof Error ? error.message : String(error) });
      if (policy === 'effect') throw new WorkflowInterrupted(`${key} has an uncertain outcome: ${String(error)}`);
      throw error;
    }
    this.save({ ...started, status: 'completed', value });
    return value;
  }
}
