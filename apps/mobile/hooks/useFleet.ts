import * as React from 'react';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';

/**
 * Self-contained state for one conductor fan-out. Kept OUT of the giant useLucidAsk provider on
 * purpose — it just borrows the shared room client (getSharedRoomClient) and drives the two-phase
 * `conduct` protocol: `plan()` streams a FleetPlan to review, `run()` executes an approved plan and
 * tracks each worker's lane. A worker's own code frames arrive under `requestId === workerId`, so
 * `run()` subscribes each worker the moment the (re-emitted) plan lands and routes its frames into
 * that lane — the same shape a coding session uses, so a lane can later render with ChatSurface.
 */

export type FleetPhase =
  | 'idle'
  | 'planning'
  | 'planned'
  | 'running'
  | 'done'
  | 'error';

export interface WorkerLane {
  workerId: string;
  title: string;
  status: WorkerStatus;
  detail?: string;
  diffStat?: { added: number; removed: number; files: number };
  transcript: string;
  diff?: string;
  branch?: string;
}

export interface FleetState {
  phase: FleetPhase;
  goal: string;
  repoId?: string;
  plan?: FleetPlan;
  /** The lead's planning narration (deltas), shown while a plan is being formed. */
  narration: string;
  workers: Record<string, WorkerLane>;
  conflicts: { workerId: string; paths: string[]; message: string }[];
  result?: { branch: string; merged: number; total: number };
  error?: string;
}

const INITIAL: FleetState = {
  phase: 'idle',
  goal: '',
  narration: '',
  workers: {},
  conflicts: [],
};

export function useFleet() {
  const [state, setState] = React.useState<FleetState>(INITIAL);

  const plan = React.useCallback((repoId: string, goal: string) => {
    const client = getSharedRoomClient();
    if (!client) {
      setState({ ...INITIAL, phase: 'error', error: 'Not connected to Lucid.' });
      return;
    }
    setState({ ...INITIAL, phase: 'planning', goal, repoId });
    const cb: AskCallbacks = {
      onDelta: (t) => setState((s) => ({ ...s, narration: s.narration + t })),
      onFleetPlan: (p) => setState((s) => ({ ...s, plan: p, phase: 'planned' })),
      onDone: () =>
        setState((s) =>
          s.plan
            ? s
            : { ...s, phase: 'error', error: 'Lucid returned no fan-out plan.' },
        ),
      onError: (m) => setState((s) => ({ ...s, phase: 'error', error: m })),
    };
    client.conduct(repoId, 'plan', goal, cb);
  }, []);

  const run = React.useCallback(
    (repoId: string, goal: string, approved: FleetPlan) => {
      const client = getSharedRoomClient();
      if (!client) {
        setState((s) => ({ ...s, phase: 'error', error: 'Not connected to Lucid.' }));
        return;
      }
      const workers: Record<string, WorkerLane> = {};
      for (const w of approved.workers) {
        workers[w.workerId] = {
          workerId: w.workerId,
          title: w.title,
          status: 'queued',
          transcript: '',
        };
      }
      setState((s) => ({ ...s, phase: 'running', plan: approved, workers, conflicts: [] }));

      const patchWorker = (id: string, patch: Partial<WorkerLane>) =>
        setState((s) =>
          s.workers[id]
            ? { ...s, workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } } }
            : s,
        );

      const runCb: AskCallbacks = {
        onDelta: () => {},
        onDone: () => setState((s) => (s.phase === 'running' ? { ...s, phase: 'done' } : s)),
        onError: (m) => setState((s) => ({ ...s, phase: 'error', error: m })),
        onFleetPlan: (p) => {
          // Re-emitted at the start of `run` (now carrying parentTaskId). Subscribe every worker
          // synchronously so its frames — which arrive next, under requestId===workerId — land in
          // its lane. Safe against races: messages are ordered on one socket.
          for (const w of p.workers) {
            const id = w.workerId;
            const wcb: AskCallbacks = {
              onDelta: (t) =>
                setState((s) =>
                  s.workers[id]
                    ? {
                        ...s,
                        workers: {
                          ...s.workers,
                          [id]: { ...s.workers[id]!, transcript: s.workers[id]!.transcript + t },
                        },
                      }
                    : s,
                ),
              onToolCall: () => {},
              onCodeResult: (diff, branch) => patchWorker(id, { diff, branch }),
              onDone: () => {},
              onCancelled: () => {},
              onError: () => {},
            };
            client.subscribeWorker(id, wcb);
          }
          setState((s) => ({ ...s, plan: p }));
        },
        onWorkerStatus: (workerId, status, meta) =>
          patchWorker(workerId, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          }),
        onFleetConflict: (workerId, paths, message) =>
          setState((s) => ({ ...s, conflicts: [...s.conflicts, { workerId, paths, message }] })),
        onFleetDone: (meta) => setState((s) => ({ ...s, result: meta, phase: 'done' })),
      };
      client.conduct(repoId, 'run', goal, runCb, approved);
    },
    [],
  );

  const reset = React.useCallback(() => setState(INITIAL), []);

  return { state, plan, run, reset };
}
