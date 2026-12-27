import {
  encodeSession,
  type AgentExecutor,
  type AgentProvider,
  type ExecutorRunInput,
  type SteeringOptions,
  type ExecutorResult,
  type ExecutorStreamEvent,
  type ProviderRunRef,
  type ProviderInspection,
} from '@lucidity/runtime';
import type { RuntimeStore } from './runtimeStore.js';
import type { TurnLogStore } from './turnLog.js';

export interface SavedProviderRun extends ProviderRunRef {
  version: 1;
  requestId: string;
  provider: AgentProvider;
  ownerPid: number;
  cwd?: string;
  model?: string;
  effort?: string;
  result?: ExecutorResult;
}

/** Persist provider evidence before callers transform or publish their result. */
export class RecoveryExecutor implements AgentExecutor {
  constructor(private readonly executor: AgentExecutor, private readonly provider: AgentProvider, private readonly store?: RuntimeStore) {}
  get name() { return this.executor.name; }
  get strictResume() { return this.executor.strictResume; }
  get recoveryCapability() { return this.executor.recoveryCapability; }
  inspect(ref: ProviderRunRef, options?: { cwd?: string; timeoutMs?: number }): Promise<ProviderInspection> {
    return this.executor.inspect?.(ref, options) ?? Promise.resolve({ status: 'unsupported', reason: 'Provider history inspection is unavailable.' });
  }
  models() { return this.executor.models?.() ?? Promise.resolve([]); }
  mcpStatus(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) { return this.executor.mcpStatus?.(input) ?? Promise.reject(new Error('MCP status is unavailable.')); }
  usage(options?: import('@lucidity/runtime').UsageOptions) { return this.executor.usage?.(options) ?? Promise.reject(new Error('Usage is unavailable.')); }
  commands(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) { return this.executor.commands?.(input) ?? Promise.resolve([]); }
  steeringState(id: string) { return this.executor.steeringState?.(id) ?? 'unknown'; }
  steer(id: string, text: string, images?: ExecutorRunInput['images'], options?: SteeringOptions) { return this.executor.steer?.(id, text, images, options) ?? Promise.reject(new Error('Steering is unavailable.')); }
  interrupt(id: string) { return this.executor.interrupt?.(id) ?? Promise.resolve(false); }
  async dispose() { await this.executor.dispose?.(); }
  async run(input: ExecutorRunInput): Promise<ExecutorResult> {
    // Non-streaming consumers may validate or transform structured results.
    return this.executor.run(input);
  }
  async *runStream(input: ExecutorRunInput): AsyncIterable<ExecutorStreamEvent> {
    if (!this.executor.runStream) throw new Error('Streaming is unavailable.');
    const request = input.requestId && this.store?.command(input.requestId);
    const recordable = request && (request.kind === 'code' || (request.kind === 'ask' && !request.dayPlan && !request.projectPlan));
    if (!recordable) { yield* this.executor.runStream(input); return; }
    let saved: SavedProviderRun = {
      version: 1, requestId: input.requestId!, provider: this.provider, ownerPid: process.pid,
      accountId: input.accountId,
      cwd: input.cwd, sessionId: input.resume ?? input.sessionId, model: input.model, effort: input.effort,
    };
    const persist = (patch: Partial<SavedProviderRun>) => {
      saved = { ...saved, ...patch };
      this.store!.set('provider-runs', saved.requestId, saved);
    };
    persist({});
    for await (const event of this.executor.runStream({ ...input, onRecovery: (ref) => { persist(ref); input.onRecovery?.(ref); } })) {
      if (event.type === 'session') persist({ sessionId: event.sessionId });
      if (event.type === 'done') persist({ result: event, sessionId: event.sessionId ?? saved.sessionId });
      yield event;
    }
  }
}

function processAlive(pid?: number): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/** Called under DaemonLease, before constructing queues or starting any new work. */
export async function recoverProviderRuns(logs: TurnLogStore, providers: Record<AgentProvider, AgentExecutor>, alive = processAlive): Promise<void> {
  for (const saved of logs.runtime.list<SavedProviderRun>('provider-runs')) {
    const state = logs.read(saved.requestId);
    const terminal = state.frames.at(-1);
    if (state.terminated && terminal?.code !== 'interrupted_unknown') continue;
    if (saved.version !== 1) continue;
    // A surviving native child can still own a workspace even after its daemon died.
    if (alive(saved.ownerPid) || alive(saved.pid))
      throw new Error(`Cannot recover ${saved.requestId}: its prior provider owner is still running. Wait for it to exit before restarting Lucidity.`);
    let evidence: ProviderInspection;
    if (saved.result) evidence = { status: 'completed', result: saved.result };
    else {
      try {
        evidence = await providers[saved.provider].inspect?.(saved, { cwd: saved.cwd, timeoutMs: 10_000 }) ??
          { status: 'unsupported', reason: 'Provider history inspection is unavailable.' };
      } catch { evidence = { status: 'unknown', reason: 'Provider history inspection failed.' }; }
    }
    const sessionId = saved.sessionId ? encodeSession({ provider: saved.provider, accountId: saved.accountId, id: saved.sessionId, model: saved.model, effort: saved.effort }) : undefined;
    const reconciliation = { requestId: saved.requestId, checkedAt: new Date().toISOString(), ...evidence,
      ...(evidence.status === 'completed' ? { result: { ...evidence.result, sessionId } } : {}) };
    // Already-terminal unknown runs retain their original event stream. Review reads this linked record.
    logs.runtime.set('reconciliation', saved.requestId, reconciliation);
    if (!state.terminated && evidence.status === 'completed') {
      if (sessionId) logs.append(saved.requestId, { type: 'session', requestId: saved.requestId, sessionId });
      logs.append(saved.requestId, { type: 'done', requestId: saved.requestId, ...evidence.result, sessionId, recovered: true });
    }
  }
}
