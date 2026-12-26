import type { RuntimeStore } from '../runtimeStore.js';

export type CancellationActor = 'owner' | 'orchestrator' | 'system' | 'provider' | 'unknown';
export type StopAttribution = { actor: CancellationActor; reason?: string };

const stops = 'code-turn-stops';
const finishing = new WeakSet<AbortController>();

export function finishTurn(controller: AbortController) {
  finishing.add(controller);
}

/** Only the live dispatch can stop a turn. A repeated request keeps the first attribution. */
export function requestTurnStop(store: RuntimeStore, id: string, controller: AbortController | undefined,
  attribution: StopAttribution): boolean {
  if (!controller || finishing.has(controller)) return false;
  if (controller.signal.aborted) return !!store.get(stops, id);
  try {
    if (store.command(id)?.kind === 'code') store.set(stops, id, attribution);
  } catch (error) {
    // The stop button must still work when storage fails. An agent tool needs a durable receipt.
    if (attribution.actor === 'orchestrator') throw error;
  }
  controller.abort();
  return true;
}

export function recordObservedStop(store: RuntimeStore, id: string, actor: 'system' | 'provider') {
  try {
    if (store.command(id)?.kind === 'code' && !store.status(id).terminated && !store.get(stops, id))
      store.set(stops, id, { actor } satisfies StopAttribution);
  }
  catch { /* Preserve normal shutdown even if storage is unavailable. */ }
}

export function abortTurnForShutdown(store: RuntimeStore, id: string, controller: AbortController) {
  if (!controller.signal.aborted && !finishing.has(controller)) recordObservedStop(store, id, 'system');
  // Even a buffered result can still have provider cleanup waiting on the signal.
  controller.abort();
}

export function cancellationStatus(store: RuntimeStore, id: string) {
  const terminal = store.terminal(id);
  const attribution = store.get<StopAttribution>(stops, id);
  if (terminal?.type === 'cancelled') return { phase: 'stopped' as const, ...(attribution ?? { actor: 'unknown' as const }) };
  if (!attribution && (terminal?.code === 'interrupted_unknown' || terminal?.code === 'agent_exchange_interrupted'))
    return { phase: 'unconfirmed' as const, actor: 'unknown' as const };
  if (!attribution) return undefined;
  return { phase: terminal ? 'unconfirmed' as const : 'requested' as const, ...attribution };
}
