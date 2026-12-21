export const CODE_TURN_TRACE_PREFIX = 'code-turn-trace ';
export const CODE_TURN_TRACE_LIMIT = 4096;

export const codeTurnStages = [
  'submit', 'submit_received', 'outbox_save_start', 'outbox_saved',
  'delivery_status_start', 'delivery_status_missing', 'delivery_status_accepted',
  'transport_attempt', 'socket_write', 'transport_error', 'acceptance_observed', 'desktop_first_delta',
  'relay_received', 'relay_forwarded', 'relay_unrouted',
  'daemon_received', 'sqlite_accept_start', 'sqlite_committed', 'duplicate_receipt',
  'queue_started', 'provider_pipeline_start', 'provider_setup_start', 'provider_ready',
  'inference_dispatch', 'provider_first_delta', 'delta_committed',
  'transcript_committed', 'transcript_frame',
] as const;

export type CodeTurnStage = typeof codeTurnStages[number];
export type CodeTurnProcess = 'desktop' | 'renderer' | 'relay' | 'daemon';
export type CodeTurnTraceRecord = {
  requestId: string;
  stage: CodeTurnStage;
  process: `${CodeTurnProcess}/${string}`;
  monotonicMs: number;
  attempt?: number;
};

const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages = new Set<string>(codeTurnStages);

export function isOrdinaryCodeTraceRequest(value: {
  kind: string;
  stream?: boolean;
  prompt?: string;
  agentMessage?: unknown;
  agentContinuationOf?: string;
  scheduledTaskId?: string;
  senderKind?: string;
}): boolean {
  return value.kind === 'code' && value.stream === true && !!value.prompt?.trim() &&
    !/^[!/]/.test(value.prompt.trimStart()) &&
    (!value.senderKind || value.senderKind === 'human') && !value.agentMessage && !value.agentContinuationOf && !value.scheduledTaskId;
}

/** The budget is per process instance. All retained clocks and attempt numbers are local to it. */
export function createCodeTurnTrace(role: CodeTurnProcess, enabled: boolean, options: {
  now?: () => number;
  write?: (line: string) => void;
  limit?: number;
} = {}) {
  const now = options.now ?? (() => performance.now());
  const write = options.write ?? ((line: string) => console.info(line));
  const limit = options.limit ?? CODE_TURN_TRACE_LIMIT;
  let process: CodeTurnTraceRecord['process'] | undefined;
  let remaining = enabled ? limit : 0;
  const counts = new Map<string, number>();

  function emit(requestId: string, stage: CodeTurnStage, at?: number, attempt?: number): boolean {
    if (!remaining) return false;
    const monotonicMs = at ?? now();
    if (!requestIdPattern.test(requestId) || !stages.has(stage) || !Number.isFinite(monotonicMs) ||
      monotonicMs < 0 || (attempt !== undefined && (!Number.isSafeInteger(attempt) || attempt < 1))) return false;
    try {
      process ??= `${role}/${globalThis.crypto.randomUUID()}`;
      const record: CodeTurnTraceRecord = { requestId, stage, process, monotonicMs, attempt };
      remaining--;
      write(CODE_TURN_TRACE_PREFIX + JSON.stringify(record));
      if (!remaining) write(CODE_TURN_TRACE_PREFIX + 'limit reached');
      return true;
    } catch {
      // Diagnostics must never interfere with delivery or the provider.
      return false;
    }
  }

  function count(requestId: string, stage: CodeTurnStage): number {
    return enabled ? counts.get(`${requestId}:${stage}`) ?? 0 : 0;
  }

  function first(requestId: string, stage: CodeTurnStage, at?: number, attempt?: number): boolean {
    if (!remaining || count(requestId, stage) || !emit(requestId, stage, at, attempt)) return false;
    counts.set(`${requestId}:${stage}`, 1);
    return true;
  }

  function next(requestId: string, stage: CodeTurnStage, at?: number): number | undefined {
    if (!remaining) return undefined;
    const attempt = count(requestId, stage) + 1;
    if (!emit(requestId, stage, at, attempt)) return undefined;
    counts.set(`${requestId}:${stage}`, attempt);
    return attempt;
  }

  return { enabled, now: () => remaining ? now() : undefined, emit, first, next, count };
}
