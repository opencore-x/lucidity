import { randomUUID } from 'node:crypto';

// A roster id identifies a conversation. Only its scoped MCP server gets the live Orchestrator turn token.
const turns = new Map<string, { requestId: string; sourceId: string; signal?: AbortSignal }>();

export function openWorkerNamingTurn(requestId: string, sourceId: string, signal?: AbortSignal) {
  const token = randomUUID();
  turns.set(token, { requestId, sourceId, signal });
  return { token, close: () => { turns.delete(token); } };
}

export function canNameWorker(token: string, requestId: string, sourceId: string): boolean {
  const turn = turns.get(token);
  return !!turn && !turn.signal?.aborted && turn.requestId === requestId && turn.sourceId === sourceId;
}
