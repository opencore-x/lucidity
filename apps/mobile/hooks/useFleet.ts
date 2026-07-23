import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';
import type { AskMessage } from '@/hooks/useLucidAsk';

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
  /** The in-flight chat turn's request id, so it can be stopped. */
  turnId?: string;
  /** This worker's own PR once delivered (per-feature delivery); `prError` if it couldn't open. */
  prUrl?: string;
  prError?: string;
}

/**
 * Render a worker's stream through the SAME ChatSurface the single-agent chat uses, by adapting its
 * lane into AskMessages: the brief as the opening user bubble, then the worker's whole transcript as
 * one lucid bubble carrying its diff. Phase-A stopgap — lossy only in that multi-turn steer collapses
 * into a single blob; Phase B replaces `transcript: string` with real per-turn `messages` and this
 * adapter goes away.
 */
export function laneToMessages(lane: WorkerLane): AskMessage[] {
  return [
    { id: `${lane.workerId}-brief`, role: 'user', text: lane.brief },
    {
      id: `${lane.workerId}-reply`,
      role: 'lucid',
      text: lane.transcript,
      tools: [],
      mode: 'worktree',
      ...(lane.diff ? { diff: lane.diff } : {}),
      ...(lane.branch ? { branch: lane.branch } : {}),
      state: lane.sending ? 'streaming' : lane.status === 'failed' ? 'error' : 'done',
    },
  ];
}

export interface FleetState {
  phase: FleetPhase;
  /** Which flow is live once fanned out. */
  flow: 'auto' | 'chat' | null;
  /** The conduct turn's request id (auto run / integrate), so the whole fleet can be stopped. */
  conductTurnId?: string;
  goal: string;
  repoId?: string;
  plan?: FleetPlan;
  /** The lead's planning narration (deltas), shown while a plan forms. */
  narration: string;
  workers: Record<string, WorkerLane>;
  conflicts: { workerId: string; paths: string[]; message: string }[];
  result?: { delivered: number; total: number };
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
        onWorkerPr: (workerId, meta) =>
          patchWorker(workerId, {
            ...(meta.url ? { prUrl: meta.url } : {}),
            ...(meta.error ? { prError: meta.error } : {}),
          }),
        onFleetDone: (meta) => setState((s) => ({ ...s, result: meta, phase: 'done' })),
      };
      const id = client.conduct(repoId, phase, goal, cb, approved);
      setState((s) => ({ ...s, conductTurnId: id }));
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

  // Incremental: add ONE more worker to the running fleet WITHOUT resetting the others — fires a
  // one-worker auto run that delivers its own PR. This is "keep telling Lucid what you want": each
  // call spins up another agent in parallel. Because per-feature delivery makes workers fully
  // independent, a spawn is just a run with a single-worker plan; the lanes accumulate here.
  const spawn = React.useCallback(
    (repoId: string, brief: string, title?: string): string | null => {
      const client = getSharedRoomClient();
      if (!client) {
        setState((s) => ({ ...s, phase: 'error', error: 'Not connected to Lucid.' }));
        return null;
      }
      const trimmed = brief.trim();
      if (!trimmed) return null;
      const workerId = uuidv7();
      const laneTitle = (title?.trim() || trimmed.split('\n')[0] || 'New task').slice(0, 80);
      const singlePlan: FleetPlan = {
        goal: laneTitle,
        workers: [
          {
            workerId,
            title: laneTitle,
            brief: trimmed,
            ownedPaths: [],
            mergeOrder: Object.keys(stateRef.current.workers).length + 1,
          },
        ],
      };
      setState((s) => ({
        ...s,
        phase: 'running',
        flow: 'auto',
        repoId,
        workers: {
          ...s.workers,
          [workerId]: { workerId, title: laneTitle, brief: trimmed, status: 'working', transcript: '' },
        },
        result: undefined,
      }));
      const cb: AskCallbacks = {
        onDelta: () => {},
        onDone: () => {},
        onError: (m) => patchWorker(workerId, { status: 'failed', detail: m }),
        onFleetPlan: (p) => {
          for (const pw of p.workers) client.subscribeWorker(pw.workerId, autoWorkerCb(pw.workerId));
        },
        onWorkerStatus: (wid, status, meta) =>
          patchWorker(wid, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          }),
        onWorkerPr: (wid, meta) =>
          patchWorker(wid, {
            ...(meta.url ? { prUrl: meta.url } : {}),
            ...(meta.error ? { prError: meta.error } : {}),
          }),
        // One worker delivered; others may still be running or yet to be added — never end the fleet.
        onFleetDone: () => {},
      };
      // ephemeral: a quick incremental spawn shouldn't create a parent task on the board.
      const id = client.conduct(repoId, 'run', trimmed, cb, singlePlan, undefined, true);
      setState((s) => ({ ...s, conductTurnId: id }));
      return workerId;
    },
    [autoWorkerCb, patchWorker],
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
            turnId: undefined,
            detail: undefined,
            ...(meta.sessionId ? { resume: meta.sessionId } : {}),
          }),
        onCancelled: () => patchWorker(workerId, { sending: false, status: 'review', turnId: undefined }),
        onError: (m) => patchWorker(workerId, { status: 'failed', sending: false, turnId: undefined, detail: m }),
      };
      const turnId = client.code(repoId, prompt, cb, resume, undefined, undefined, undefined, workerId);
      patchWorker(workerId, { turnId });
    },
    [appendDelta, patchWorker],
  );

  /** Stop a worker's in-flight chat turn (design-first). Its onCancelled settles the lane. */
  const stopWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (!client || !lane?.turnId) return;
    client.stop(lane.turnId);
  }, []);

  /** Stop the whole fleet (auto run / integrate) — cancels the conduct turn, which makes the
   *  daemon bail before integration. */
  const stopFleet = React.useCallback(() => {
    const client = getSharedRoomClient();
    const id = stateRef.current.conductTurnId;
    if (!client || !id) return;
    client.stop(id);
    setState((s) => ({ ...s, phase: s.phase === 'running' ? 'done' : s.phase }));
  }, []);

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
      onWorkerPr: (workerId, meta) =>
        patchWorker(workerId, {
          ...(meta.url ? { prUrl: meta.url } : {}),
          ...(meta.error ? { prError: meta.error } : {}),
        }),
      onFleetDone: (meta) => setState((s) => ({ ...s, result: meta, phase: 'done' })),
    };
    const id = client.conduct(repoId, 'integrate', goal, cb, approved);
    setState((s) => ({ ...s, conductTurnId: id }));
  }, [patchWorker]);

  // Kick a design-first worker off on its brief — it scopes the approach FIRST (doesn't code
  // yet), so the conversation starts and you can steer before it writes anything.
  const briefWorker = React.useCallback(
    (repoId: string, workerId: string) => {
      const lane = stateRef.current.workers[workerId];
      if (!lane || lane.sending) return;
      sendToWorker(
        repoId,
        workerId,
        `${lane.brief}\n\n(First, read the relevant code and outline how you'll approach this — don't make changes yet. Then wait for my go-ahead.)`,
      );
    },
    [sendToWorker],
  );

  // Start every worker still waiting (the board's "Start all").
  const briefAll = React.useCallback(
    (repoId: string) => {
      for (const w of Object.values(stateRef.current.workers)) {
        if (w.status === 'queued' && !w.sending) briefWorker(repoId, w.workerId);
      }
    },
    [briefWorker],
  );

  const reset = React.useCallback(() => setState(INITIAL), []);

  return {
    state,
    plan,
    run,
    setup,
    spawn,
    sendToWorker,
    briefWorker,
    briefAll,
    stopWorker,
    stopFleet,
    integrate,
    reset,
  };
}
