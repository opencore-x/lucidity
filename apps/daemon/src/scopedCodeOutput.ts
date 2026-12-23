import {
  CODE_OUTPUT_LEASE_MS, CodeOutputPullSchema, isCodeOutputTerminal, projectCodeOutput, sameCodeOutputScope,
  type CodeOutputPage, type CodeOutputReply, type CodeOutputScope, type CodeOutputSession,
} from '@lucidity/shared/code-output';
import type { RuntimeStore } from './runtimeStore.js';

const denied = { state: 'denied' } as const;
const gap = { state: 'history-required' } as const;
const unavailable = { state: 'unavailable' } as const;
const maxWaiters = 64;

/** Each transport supplies an independently verified, live receive-only authorization. */
export function scopedCodeOutput(options: {
  enabled?: boolean;
  store: Pick<RuntimeStore, 'command' | 'codeOutputPage' | 'status' | 'subscribe'>;
  /** Uses the registered workspace and current revision. Return undefined when inaccessible. */
  revision(scope: CodeOutputScope): string | undefined;
}) {
  let waiters = 0;
  const { store } = options;

  return async (raw: unknown, transport: {
    session(): CodeOutputSession | undefined;
    disconnected: AbortSignal;
  }): Promise<CodeOutputReply> => {
    if (!options.enabled || transport.disconnected.aborted) return unavailable;
    const input = CodeOutputPullSchema.safeParse(raw);
    if (!input.success) return denied;
    const { scope, sinceSeq } = input.data;
    const session = transport.session();
    if (!session) return denied;
    const { expiresAt, signal } = session;
    const live = () => {
      const current = transport.session();
      const duration = expiresAt - Date.now();
      return !signal.aborted && !transport.disconnected.aborted &&
        current?.permission === 'code-output' && current.signal === signal && current.expiresAt === expiresAt &&
        Number.isSafeInteger(expiresAt) && duration > 0 && duration <= CODE_OUTPUT_LEASE_MS &&
        sameCodeOutputScope(current.scope, scope) && options.revision(scope) === scope.revision;
    };

    if (!live() || session.permission !== 'code-output' || !sameCodeOutputScope(session.scope, scope)) return denied;
    const request = store.command(scope.requestId);
    if (request?.kind !== 'code' || request.repoId !== scope.repoId) return denied;
    if (scope.workspace.kind === 'main'
      ? !!request.workerId || request.mode !== 'in-place' || request.expectedConversationRevision !== scope.revision
      : request.workerId !== scope.workspace.workerId || request.mode === 'in-place' ||
        scope.revision !== '0' || (request.expectedConversationRevision ?? '0') !== scope.revision) return denied;

    function readPage(): CodeOutputReply {
      if (!live()) return transport.disconnected.aborted ? unavailable : denied;
      const status = store.status(scope.requestId);
      if (!status.exists || sinceSeq > status.maxSeq) return gap;
      const rows = store.codeOutputPage(scope.requestId, sinceSeq);
      const frames: CodeOutputPage['frames'] = [];
      for (const row of rows) {
        if (row.seq !== sinceSeq + frames.length + 1 || row.frame === null) return gap;
        let rawFrame: Record<string, unknown>;
        try { rawFrame = JSON.parse(row.frame); } catch { return gap; }
        if (!rawFrame || rawFrame.requestId !== scope.requestId || rawFrame.seq !== row.seq) return gap;
        const event = projectCodeOutput(rawFrame);
        if (row.seq === 1 && event?.type !== 'accepted') return gap;
        const terminal = status.terminated && row.seq === status.maxSeq;
        if (!!(event && isCodeOutputTerminal(event)) !== terminal) return gap;
        frames.push({ seq: row.seq, ...(event ? { event } : {}) });
      }
      const last = sinceSeq + frames.length;
      if (!frames.length && last !== status.maxSeq) return gap;
      if (!live()) return transport.disconnected.aborted ? unavailable : denied;
      return { state: 'ready', scope, sinceSeq, frames, terminal: status.terminated && last === status.maxSeq };
    }

    const page = readPage();
    if (page.state !== 'ready' || page.terminal || page.frames.length) return page;
    if (waiters >= maxWaiters) return unavailable;
    // The log commits before notifying subscribers. Query again after the wake, never
    // enqueue or reconstruct a turn in response to a receive request.
    waiters++;
    try {
      await new Promise<void>(resolve => {
        const wake = () => {
          clearTimeout(timer);
          unsubscribe();
          signal.removeEventListener('abort', wake);
          transport.disconnected.removeEventListener('abort', wake);
          resolve();
        };
        const unsubscribe = store.subscribe(scope.requestId, wake);
        const timer = setTimeout(wake, Math.max(0, Math.min(1_000, expiresAt - Date.now())));
        signal.addEventListener('abort', wake, { once: true });
        transport.disconnected.addEventListener('abort', wake, { once: true });
        if (!live() || store.status(scope.requestId).maxSeq !== sinceSeq) wake();
      });
      return readPage();
    } finally { waiters--; }
  };
}
