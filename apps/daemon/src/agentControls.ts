import { uuidv7 } from 'uuidv7';
import { createHash } from 'node:crypto';
import { CodexRpcError, TurnNotRunningError, type AgentExecutor, type ExecutorApproval, type ExecutorImage, type SteeringState, type SteeringOptions } from '@lucidity/runtime';

/** Desktop queues a new turn only on this definitive non-delivery receipt. */
export const STEER_UNAVAILABLE = 'This turn cannot accept a correction now. Queue a new message instead.';

export interface SteeringEvent {
  requestId: string;
  controlId?: string;
  provider: string;
  at: string;
  durationMs: number;
  stateBefore: SteeringState;
  stateAfter: SteeringState;
  outcome: 'accepted' | 'not_running' | 'failed';
  failure?: 'rejected' | 'timeout' | 'disconnected' | 'aborted' | 'unknown';
  rpcMethod?: 'turn/steer' | 'other';
  rpcCode?: number;
}

/** Human decisions are scoped to an active request and expire when it ends. */
export class AgentControls {
  private pending = new Map<
    string,
    { requestId: string; settle: (allow: boolean) => void; publish: () => void }
  >();
  private receipts = new Map<
    string,
    {
      fingerprint: string;
      result: Promise<{ accepted: boolean; message?: string }>;
    }
  >();
  constructor(private readonly providers: AgentExecutor[], private readonly onSteer?: (event: SteeringEvent) => void) {}

  async steer(requestId: string, prompt: string, images?: ExecutorImage[], controlId?: string, options?: SteeringOptions): Promise<void> {
    // The two providers own disjoint request maps. A missing request is rejected;
    // it is never converted into a fresh task.
    const outcomes = await Promise.allSettled(
      this.providers.map(async (p) => {
        const started = performance.now();
        // Logging and optional diagnostics must never change delivery semantics.
        const state = (): SteeringState => {
          try { return p.steeringState?.(requestId) ?? 'unknown'; }
          catch { return 'unknown'; }
        };
        const stateBefore = state();
        const report = (details: Pick<SteeringEvent, 'outcome' | 'failure' | 'rpcMethod' | 'rpcCode'>) => {
          try {
            this.onSteer?.({ requestId, controlId, provider: p.name, at: new Date().toISOString(),
              durationMs: Math.round(performance.now() - started), stateBefore, stateAfter: state(), ...details });
          } catch { /* A diagnostic sink cannot reject an accepted correction. */ }
        };
        try {
          if (!p.steer) throw new TurnNotRunningError();
          if (options) await p.steer(requestId, prompt, images, options);
          else await p.steer(requestId, prompt, images);
          report({ outcome: 'accepted' });
        } catch (error) {
          // Never emit prompts, image data, raw error messages or provider payloads.
          report(error instanceof TurnNotRunningError ? { outcome: 'not_running' } : {
            outcome: 'failed',
            ...(error instanceof CodexRpcError ? {
              failure: error.failure, rpcMethod: error.method === 'turn/steer' ? 'turn/steer' : 'other',
              rpcCode: Number.isSafeInteger(error.code) ? error.code : undefined,
            } : { failure: error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'unknown' }),
          });
          throw error;
        }
      }),
    );
    if (outcomes.some((r) => r.status === 'fulfilled')) return;
    const failure = outcomes.find(r => r.status === 'rejected' && !(r.reason instanceof TurnNotRunningError));
    if (failure?.status === 'rejected') throw failure.reason;
    throw new Error(STEER_UNAVAILABLE);
  }

  async interrupt(requestId: string): Promise<boolean> {
    const results = await Promise.all(
      this.providers.map(
        (provider) => provider.interrupt?.(requestId) ?? false,
      ),
    );
    return results.some(Boolean);
  }

  request(
    requestId: string,
    approval: ExecutorApproval,
    signal: AbortSignal | undefined,
    send: (frame: unknown) => void,
    timeoutMs: number | null = 5 * 60_000,
  ): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    const id = uuidv7();
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (allow: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.pending.delete(id);
        send({ type: 'approval_resolved', requestId, id });
        resolve(allow);
      };
      const abort = () => settle(false);
      const timer = timeoutMs === null ? undefined : setTimeout(abort, timeoutMs);
      const publish = () =>
        send({
          type: 'approval_request',
          id,
          requestId,
          toolName: approval.toolName,
          toolInput: approval.toolInput,
          cwd: approval.cwd,
        });
      this.pending.set(id, { requestId, settle, publish });
      signal?.addEventListener('abort', abort, { once: true });
      publish();
    });
  }

  /** Reconfirm live approvals after a pull, beyond the phone's saved sequence. */
  publishPending(requestId: string): void {
    for (const approval of this.pending.values())
      if (approval.requestId === requestId) approval.publish();
  }

  approve(requestId: string, approvalId: string, allow: boolean): void {
    const approval = this.pending.get(approvalId);
    if (!approval || approval.requestId !== requestId)
      throw new Error('This permission request has expired.');
    approval.settle(allow);
  }

  /** Transport retries with the same id reuse the decision, not the side effect. */
  once(
    id: string,
    payload: string,
    action: () => Promise<void>,
  ): Promise<{ accepted: boolean; message?: string }> {
    // Image controls can be large; retain only their identity for retry checks.
    const fingerprint = createHash('sha256').update(payload).digest('hex');
    const old = this.receipts.get(id);
    if (old)
      return old.fingerprint === fingerprint
        ? old.result
        : Promise.resolve({
            accepted: false,
            message: 'Control request ID was reused with different input.',
          });
    const result = Promise.resolve()
      .then(action)
      .then(
        () => ({ accepted: true }),
        (error: unknown) => ({
          accepted: false,
          message:
            error instanceof Error ? error.message : 'Control request failed.',
        }),
      );
    this.receipts.set(id, { fingerprint, result });
    if (this.receipts.size > 1000)
      this.receipts.delete(this.receipts.keys().next().value!);
    return result;
  }

  end(requestId: string): void {
    for (const approval of this.pending.values())
      if (approval.requestId === requestId) approval.settle(false);
  }
}
