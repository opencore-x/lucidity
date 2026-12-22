import type { AskMessage } from '@/hooks/useLucidAsk';
import { restoreCachedTurn } from './turnRecovery';
import type { WorkerLane } from '@/hooks/useWorktrees';

/**
 * Reconcile persisted worker lanes on hydrate (#302).
 *
 * Nothing is running when this is called. The room client's per-request subscriptions died with
 * the process, so a lane restored exactly as saved would spin on a `streaming` bubble that no
 * frame will ever arrive for, and offer a Stop button wired to a request id nobody holds any
 * more. `healOrphanedTurns` in `useLucidAsk` makes the same call for Solo transcripts; this is
 * that, minus the pull recovery it can do and this can't yet.
 *
 * Kept pure and away from the hook so the awkward half is testable without React.
 */

/** What a cut-off worker bubble says once it's settled. */
export const CUT_OFF_NOTE = 'Cut off when Lucidity restarted.';
/** What the card says under a worker whose run we stopped hearing about. */
export const LOST_DETAIL = 'Lucidity restarted while this was running. Open it to catch up.';

export interface QueuedWorkerTurn {
  id: string;
  repoId: string;
  prompt: string;
}

/** Shared display/snapshot shape; queued bubbles never enter the live reply buffer. */
export function queuedWorkerMessages(turns: QueuedWorkerTurn[] = []): AskMessage[] {
  return turns.flatMap((turn) => [
    { id: `queued-user-${turn.id}`, role: 'user' as const, text: turn.prompt },
    { id: turn.id, role: 'lucid' as const, text: '', state: 'queued' as const },
  ]);
}

export function healLanes(workers: Record<string, WorkerLane>, now = Date.now()): Record<string, WorkerLane> {
  const out: Record<string, WorkerLane> = {};
  for (const [id, lane] of Object.entries(workers)) {
    // `queued` counts as running: the daemon owns it, it's waiting on a parallel-cap slot there,
    // and the phone will hear nothing about it either way.
    const wasRunning = lane.status === 'working' || lane.status === 'queued';
    // Straight off disk, so don't assume the shape: a lane written by an older build (or a file
    // that half survived something) must degrade to an empty chat, never throw. A throw here
    // would escape into the hydrate effect and leave the board never persisting again.
    const saved = Array.isArray(lane.messages) ? lane.messages : [];
    const messages = saved.flatMap((m) => {
      if (m.role !== 'lucid') return [m];
      if (m.requestId && ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? ''))
        return [restoreCachedTurn(m, now) ?? m];
      if (m.state === 'queued')
        return [
          {
            ...m,
            state: 'error' as const,
            note: 'This queued message was not sent before Lucidity restarted.',
          },
        ];
      if (m.state !== 'streaming' && m.state !== 'interrupted') return [m];
      // Nothing was ever streamed into it, so there's no partial answer worth keeping and an
      // empty bubble would just sit there looking broken. The user turn above it stays.
      const hasBody = !!m.text || !!m.tools?.length || !!m.artifacts?.length || !!m.attachments?.length;
      if (!hasBody) return [];
      return [{ ...m, state: 'incomplete' as const, note: CUT_OFF_NOTE }];
    });
    out[id] = {
      ...lane,
      messages,
      // `blocked` renders as NEEDS YOU, which is the only honest card here. The daemon outlives
      // the app and very likely kept coding, so `failed` would be a lie; `review` would claim a
      // finished diff the phone never received. Only the user can find out where it actually got to.
      ...(wasRunning ? { status: 'blocked' as const, detail: LOST_DETAIL } : {}),
      // Every in-flight flag refers to a turn that died with the process.
      ...(lane.setupState === 'creating' ? { setupState: 'setup_failed' as const, detail: 'Worktree setup was interrupted. Reconnect to check its status, or retry setup.' } : {}),
      sending: false,
      turnId: undefined,
    };
  }
  return out;
}
