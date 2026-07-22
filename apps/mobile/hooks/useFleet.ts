import * as React from 'react';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';

/**
 * State for one conductor fan-out. Kept OUT of the giant useLucidAsk provider — it borrows the
 * shared room client and drives the `conduct` protocol. Two flows:
 *  - AUTO ("fan out & run"): `run()` dispatches every worker to code and integrates — hands-off.
 *  - DESIGN-FIRST ("fan out & chat"): `setup()` creates the worktrees without coding; you
 *    `sendToWorker()` to chat each one into shape (it codes as you direct); `integrate()` merges.
 *
 * A worker's frames route two different ways: in AUTO they arrive under `requestId === workerId`
 * (subscribed here); in CHAT they arrive under a `code` turn's own id (the code() callback). Both
 * update the same lane.
 */

export type FleetPhase =
  | 'idle'
  | 'planning'
  | 'planned'
  | 'ready' // design-first: workers created, ready to brief
  | 'running'
  | 'done'
  | 'error';

export interface WorkerLane {
  workerId: string;
  title: string;
  brief: string;
  status: WorkerStatus;
  detail?: string;
  diffStat?: { added: number; removed: number; files: number };
  transcript: string;
  diff?: string;
  branch?: string;
  /** The worker's Claude session id, so a follow-up chat turn continues its conversation. */
  resume?: string;
  /** A chat turn to this worker is in flight. */
  sending?: boolean;
}

export interface FleetState {
  phase: FleetPhase;
  /** Which flow is live once fanned out. */
  flow: 'auto' | 'chat' | null;
  goal: string;
  repoId?: string;
  plan?: FleetPlan;
  /** The lead's planning narration (deltas), shown while a plan forms. */
  narration: string;
  workers: Record<string, WorkerLane>;
  conflicts: { workerId: string; paths: string[]; message: string }[];
  result?: { branch: string; merged: number; total: number };
  error?: string;
}

const INITIAL: FleetState = {
  phase: 'idle',
  flow: null,
  goal: '',
  narration: '',
  workers: {},
  conflicts: [],
};

function toolVerb(name: string): string {
  return name === 'Read'
    ? 'Reading a file…'
    : name === 'Edit' || name === 'Write' || name === 'MultiEdit'
      ? 'Editing…'
      : name === 'Bash'
        ? 'Running a command…'
        : name === 'Grep' || name === 'Glob'
          ? 'Searching…'
          : `${name}…`;
}
function lastLine(s: string): string | undefined {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
}

export function useFleet() {
  const [state, setState] = React.useState<FleetState>(INITIAL);
  const stateRef = React.useRef(state);
  stateRef.current = state;

  const patchWorker = React.useCallback((id: string, patch: Partial<WorkerLane>) => {
    setState((s) =>
      s.workers[id]
        ? { ...s, workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } } }
        : s,
    );
  }, []);

  const appendDelta = React.useCallback((id: string, t: string) => {
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      const transcript = lane.transcript + t;
      return {
        ...s,
        workers: {
          ...s.workers,
          [id]: { ...lane, transcript, detail: lastLine(transcript)?.slice(0, 90) ?? lane.detail },
        },
      };
    });
  }, []);

  const lanesFromPlan = (p: FleetPlan): Record<string, WorkerLane> => {
    const workers: Record<string, WorkerLane> = {};
    for (const w of p.workers) {
      workers[w.workerId] = {
        workerId: w.workerId,
        title: w.title,
        brief: w.brief,
        status: 'queued',
        transcript: '',
      };
    }
    return workers;
  };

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
        setState((s) => (s.plan ? s : { ...s, phase: 'error', error: 'Lucid returned no fan-out plan.' })),
      onError: (m) => setState((s) => ({ ...s, phase: 'error', error: m })),
    };
    client.conduct(repoId, 'plan', goal, cb);
  }, []);

  // Frames for a worker's OWN stream in the AUTO flow (requestId === workerId).
  const autoWorkerCb = React.useCallback(
    (id: string): AskCallbacks => ({
      onDelta: (t) => appendDelta(id, t),
      onToolCall: (name, phase) => {
        if (phase === 'start') patchWorker(id, { detail: toolVerb(name) });
      },
      onCodeResult: (diff, branch) => patchWorker(id, { diff, branch }),
      onDone: () => {},
      onCancelled: () => {},
      onError: () => {},
    }),
    [appendDelta, patchWorker],
  );

  const startFleet = React.useCallback(
    (phase: 'setup' | 'run', repoId: string, goal: string, approved: FleetPlan) => {
      const client = getSharedRoomClient();
      if (!client) {
        setState((s) => ({ ...s, phase: 'error', error: 'Not connected to Lucid.' }));
        return;
      }
      setState((s) => ({
        ...s,
        phase: phase === 'run' ? 'running' : 'ready',
        flow: phase === 'run' ? 'auto' : 'chat',
        plan: approved,
        goal,
        repoId,
        workers: lanesFromPlan(approved),
        conflicts: [],
        result: undefined,
      }));
      const cb: AskCallbacks = {
        onDelta: () => {},
        onDone: () =>
          setState((s) => (phase === 'run' && s.phase === 'running' ? { ...s, phase: 'done' } : s)),
        onError: (m) => setState((s) => ({ ...s, phase: 'error', error: m })),
        onFleetPlan: (p) => {
          setState((s) => ({ ...s, plan: p }));
          if (phase === 'run') {
            for (const w of p.workers) client.subscribeWorker(w.workerId, autoWorkerCb(w.workerId));
          }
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
      client.conduct(repoId, phase, goal, cb, approved);
    },
    [autoWorkerCb, patchWorker],
  );

  const run = React.useCallback(
    (repoId: string, goal: string, approved: FleetPlan) => startFleet('run', repoId, goal, approved),
    [startFleet],
  );
  const setup = React.useCallback(
    (repoId: string, goal: string, approved: FleetPlan) => startFleet('setup', repoId, goal, approved),
    [startFleet],
  );

  // Design-first: chat one worker. Continues its session (resume) so it's a real conversation, in
  // its own fleet/<repo>/<workerId> worktree. Its frames come back on the code turn's own id.
  const sendToWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string) => {
      const client = getSharedRoomClient();
      if (!client) return;
      const resume = stateRef.current.workers[workerId]?.resume;
      setState((s) => {
        const lane = s.workers[workerId];
        if (!lane) return s;
        return {
          ...s,
          workers: {
            ...s.workers,
            [workerId]: {
              ...lane,
              status: 'working',
              sending: true,
              detail: undefined,
              transcript: `${lane.transcript}\n\n🧑 ${prompt}\n\n`,
            },
          },
        };
      });
      const cb: AskCallbacks = {
        onDelta: (t) => appendDelta(workerId, t),
        onToolCall: (name, phase) => {
          if (phase === 'start') patchWorker(workerId, { detail: toolVerb(name) });
        },
        onCodeResult: (diff, branch) => patchWorker(workerId, { diff, branch }),
        onDone: (_full, meta) =>
          patchWorker(workerId, {
            status: 'review',
            sending: false,
            detail: undefined,
            ...(meta.sessionId ? { resume: meta.sessionId } : {}),
          }),
        onCancelled: () => patchWorker(workerId, { sending: false }),
        onError: (m) => patchWorker(workerId, { status: 'failed', sending: false, detail: m }),
      };
      client.code(repoId, prompt, cb, resume, undefined, undefined, undefined, workerId);
    },
    [appendDelta, patchWorker],
  );

  const integrate = React.useCallback((repoId: string, goal: string, approved: FleetPlan) => {
    const client = getSharedRoomClient();
    if (!client) return;
    setState((s) => ({ ...s, phase: 'running', conflicts: [] }));
    const cb: AskCallbacks = {
      onDelta: () => {},
      onDone: () => {},
      onError: (m) => setState((s) => ({ ...s, phase: 'error', error: m })),
      onWorkerStatus: (workerId, status) => patchWorker(workerId, { status }),
      onFleetConflict: (workerId, paths, message) =>
        setState((s) => ({ ...s, conflicts: [...s.conflicts, { workerId, paths, message }] })),
      onFleetDone: (meta) => setState((s) => ({ ...s, result: meta, phase: 'done' })),
    };
    client.conduct(repoId, 'integrate', goal, cb, approved);
  }, [patchWorker]);

  const reset = React.useCallback(() => setState(INITIAL), []);

  return { state, plan, run, setup, sendToWorker, integrate, reset };
}
