import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';
import { clampTitle } from '@/hooks/fleetLead';
import { healLanes } from '@/lib/fleetHeal';
import { loadFleet, saveFleet } from '@/lib/fleetStore';
import type { AskMessage } from '@/hooks/useLucidAsk';

/**
 * The workers running on one repo. Kept OUT of the giant useLucidAsk provider — it borrows the
 * shared room client and drives the `conduct` protocol itself.
 *
 * Lanes accumulate: each message at the board `spawn()`s another worker (a one-worker `conduct
 * run` that delivers its own PR), and `sendToWorker()` steers one you've drilled into. A worker's
 * frames arrive two ways — a spawn streams under `requestId === workerId` (subscribed here), a
 * steer under its own `code` turn's id — and both land in the same lane.
 */

export type FleetPhase = 'idle' | 'running' | 'done' | 'error';

export interface WorkerLane {
  workerId: string;
  /** The repo this worker runs on. Lanes for every repo share one fleet state, so the board and
   *  attention counts filter on this — without it a repo's cards leak onto every other repo. */
  repoId: string;
  title: string;
  brief: string;
  status: WorkerStatus;
  detail?: string;
  diffStat?: { added: number; removed: number; files: number };
  /** The worker's own chat, built exactly like the single-agent chat (useLucidAsk) so it renders
   *  through the same ChatSurface: the brief as the opening user turn, then a streaming lucid turn
   *  per run — deltas append to the last lucid message, tools anchor to it, the result carries the
   *  diff. */
  messages: AskMessage[];
  diff?: string;
  branch?: string;
  /** The worker's Claude session id, so a follow-up chat turn continues its conversation. */
  resume?: string;
  /** A chat turn to this worker is in flight. */
  sending?: boolean;
  /** The in-flight chat turn's request id, so it can be stopped. */
  turnId?: string;
  /** The conduct turn that runs this worker's spawn. A spawned worker has no `turnId` — that's
   *  only a steer — so this is the id the daemon can actually abort when the worker is removed. */
  conductId?: string;
  /** This worker's own PR once delivered (per-feature delivery); `prError` if it couldn't open. */
  prUrl?: string;
  prError?: string;
  /** A `deliver()` turn is in flight for this worker. */
  delivering?: boolean;
}

export interface FleetState {
  phase: FleetPhase;
  /** The conduct turn's request id, so the whole fleet can be stopped. */
  conductTurnId?: string;
  repoId?: string;
  workers: Record<string, WorkerLane>;
  result?: { delivered: number; total: number };
  error?: string;
}

const INITIAL: FleetState = {
  phase: 'idle',
  workers: {},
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
  const hydratedRef = React.useRef(false);

  // Hydrate the saved lanes once on mount (#302). Only `workers` is restored: `phase` and
  // `conductTurnId` describe a conduct turn that died with the process, and putting them back
  // would leave Stop firing at a request id nobody holds.
  React.useEffect(() => {
    let alive = true;
    void loadFleet()
      .then((data) => {
        if (!alive || !data) return;
        const healed = healLanes(data.workers);
        // A spawn can land while this read is still in flight, so restored lanes go UNDER
        // whatever is already live rather than over it.
        if (Object.keys(healed).length) {
          setState((s) => ({ ...s, workers: { ...healed, ...s.workers } }));
        }
      })
      .catch(() => {})
      // Unconditionally: a save we couldn't read is a reason to start empty, never a reason to
      // stop saving. Leaving this false would wedge persistence for the rest of the session.
      .finally(() => {
        hydratedRef.current = true;
      });
    return () => {
      alive = false;
    };
  }, []);

  // …then persist (debounced) on any change, once hydration is done. The guard is what stops the
  // empty initial state overwriting the file in the window before the read lands.
  React.useEffect(() => {
    if (!hydratedRef.current) return;
    const t = setTimeout(() => void saveFleet({ workers: state.workers }), 600);
    return () => clearTimeout(t);
  }, [state.workers]);

  const patchWorker = React.useCallback((id: string, patch: Partial<WorkerLane>) => {
    setState((s) =>
      s.workers[id]
        ? { ...s, workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } } }
        : s,
    );
  }, []);

  // Apply `fn` to a worker's last lucid message — where a running turn's text/tools/diff/state land.
  const patchLastLucid = React.useCallback((id: string, fn: (m: AskMessage) => AskMessage) => {
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      const msgs = lane.messages;
      let li = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return s;
      const next = msgs.slice();
      next[li] = fn(next[li]!);
      return { ...s, workers: { ...s.workers, [id]: { ...lane, messages: next } } };
    });
  }, []);

  // Open a new turn on a worker: the user's prompt, then a fresh streaming lucid message the reply
  // fills in. Mirrors useLucidAsk.runTurn so worker chats render identically to the in-place chat.
  const pushTurn = React.useCallback((id: string, userText: string) => {
    const userId = uuidv7();
    const lucidId = uuidv7();
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      return {
        ...s,
        workers: {
          ...s.workers,
          [id]: {
            ...lane,
            messages: [
              ...lane.messages,
              { id: userId, role: 'user', text: userText },
              { id: lucidId, role: 'lucid', text: '', state: 'streaming' },
            ],
          },
        },
      };
    });
  }, []);

  const appendDelta = React.useCallback((id: string, t: string) => {
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      const msgs = lane.messages;
      let li = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return s;
      const next = msgs.slice();
      const text = next[li]!.text + t;
      next[li] = { ...next[li]!, text };
      return {
        ...s,
        workers: {
          ...s.workers,
          [id]: { ...lane, messages: next, detail: lastLine(text)?.slice(0, 90) ?? lane.detail },
        },
      };
    });
  }, []);

  // Frames for a worker's OWN stream (requestId === workerId): deltas append to its last lucid
  // message, a tool anchors to it, the result carries the diff (both on the message, for the chat
  // bubble, and on the lane, for the board card's "scoped only" check).
  const autoWorkerCb = React.useCallback(
    (id: string): AskCallbacks => ({
      onDelta: (t) => appendDelta(id, t),
      onToolCall: (name, phase) => {
        if (phase === 'start') {
          patchLastLucid(id, (m) => ({
            ...m,
            tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
          }));
          patchWorker(id, { detail: toolVerb(name) });
        }
      },
      onCodeResult: (diff, branch) => {
        patchWorker(id, { diff, branch });
        patchLastLucid(id, (m) => ({ ...m, diff, branch }));
      },
      // A spawn IS the worker's first turn, so its `done` carries the session id every later
      // steer has to resume from. Dropping it here left `resume` undefined until a steer of its
      // own had finished, which meant the first thing you ever said to a worker was answered by
      // a fresh session that had never seen the brief it had just finished coding. Silent, too:
      // nothing was resumed, so the daemon had no failed resume to report as `freshStart`.
      onDone: (_full, meta) => {
        if (meta.sessionId) patchWorker(id, { resume: meta.sessionId });
      },
      onCancelled: () => {},
      onError: () => {},
    }),
    [appendDelta, patchLastLucid, patchWorker],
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
      const briefMsgId = uuidv7();
      const replyMsgId = uuidv7();
      // The Lead names a worker when it routed one, but the FIRST worker on a board skips routing
      // (nothing to route between) — so without clamping here, worker 1 wears its whole brief on
      // the card while every worker after it gets a short name.
      const laneTitle = clampTitle(title?.trim() || trimmed.split('\n')[0] || 'New task');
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
          [workerId]: {
            workerId,
            repoId,
            title: laneTitle,
            brief: trimmed,
            status: 'working',
            messages: [
              { id: briefMsgId, role: 'user', text: trimmed },
              { id: replyMsgId, role: 'lucid', text: '', state: 'streaming' },
            ],
          },
        },
        result: undefined,
      }));
      const cb: AskCallbacks = {
        onDelta: () => {},
        onDone: () => {},
        onError: (m) => {
          patchWorker(workerId, { status: 'failed', detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
        onFleetPlan: (p) => {
          for (const pw of p.workers) client.subscribeWorker(pw.workerId, autoWorkerCb(pw.workerId));
        },
        onWorkerStatus: (wid, status, meta) => {
          patchWorker(wid, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          });
          // The spawned worker's turn settles via status (it has no onDone) — close its streaming
          // lucid bubble when it leaves 'working'.
          if (status !== 'working') {
            patchLastLucid(wid, (msg) => ({ ...msg, state: status === 'failed' ? 'error' : 'done' }));
          }
        },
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
      patchWorker(workerId, { conductId: id });
      return workerId;
    },
    [autoWorkerCb, patchWorker, patchLastLucid],
  );

  // Steer a worker by drilling into its chat and talking to it. Continues its Claude session
  // (resume) so it's a real conversation, in its own fleet/<repo>/<workerId> worktree; its frames
  // come back on the code turn's own id.
  const sendToWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string) => {
      const client = getSharedRoomClient();
      if (!client) return;
      const resume = stateRef.current.workers[workerId]?.resume;
      patchWorker(workerId, { status: 'working', sending: true, detail: undefined });
      pushTurn(workerId, prompt); // a real user bubble + a fresh streaming lucid bubble
      const cb: AskCallbacks = {
        onDelta: (t) => appendDelta(workerId, t),
        onToolCall: (name, phase) => {
          if (phase === 'start') {
            patchLastLucid(workerId, (m) => ({
              ...m,
              tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
            }));
            patchWorker(workerId, { detail: toolVerb(name) });
          }
        },
        onCodeResult: (diff, branch) => {
          patchWorker(workerId, { diff, branch });
          patchLastLucid(workerId, (m) => ({ ...m, diff, branch }));
        },
        onDone: (_full, meta) => {
          patchWorker(workerId, {
            status: 'review',
            sending: false,
            turnId: undefined,
            detail: undefined,
            ...(meta.sessionId ? { resume: meta.sessionId } : {}),
          });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'done' }));
        },
        onCancelled: () => {
          patchWorker(workerId, { sending: false, status: 'review', turnId: undefined });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'cancelled' }));
        },
        onError: (m) => {
          patchWorker(workerId, { status: 'failed', sending: false, turnId: undefined, detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
      };
      const turnId = client.code(repoId, prompt, cb, resume, undefined, undefined, undefined, workerId);
      patchWorker(workerId, { turnId });
    },
    [appendDelta, patchWorker, pushTurn, patchLastLucid],
  );

  /**
   * Deliver ONE worker as its own PR, on demand.
   *
   * A spawn delivers itself: `run` ends by opening the worker's PR. But a worker you had to STEER
   * — its spawn died on a dropped socket, or it stopped to ask something and you talked it the
   * rest of the way — never reaches that tail, because a steer is a plain `code` turn. Its commits
   * would sit on `fleet/<repo>/<workerId>` with no way out of the app. This runs the daemon's
   * `integrate` phase against a one-worker plan: the same openFleetPr + worktree reclaim the auto
   * path uses, just triggered by you instead of by the end of a run.
   */
  const deliver = React.useCallback(
    (repoId: string, workerId: string) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      if (!client || !lane || lane.delivering) return;
      patchWorker(workerId, { delivering: true, prError: undefined });
      const plan: FleetPlan = {
        goal: lane.title,
        workers: [
          { workerId, title: lane.title, brief: lane.brief, ownedPaths: [], mergeOrder: 1 },
        ],
      };
      const cb: AskCallbacks = {
        onDelta: () => {},
        onWorkerPr: (wid, meta) =>
          patchWorker(wid, {
            ...(meta.url ? { prUrl: meta.url } : {}),
            ...(meta.error ? { prError: meta.error } : {}),
          }),
        onWorkerStatus: (wid, status) => patchWorker(wid, { status }),
        onDone: () => patchWorker(workerId, { delivering: false }),
        onCancelled: () => patchWorker(workerId, { delivering: false }),
        onError: (m) => patchWorker(workerId, { delivering: false, prError: m }),
      };
      // ephemeral: delivering an existing worker must not mint another task graph.
      const id = client.conduct(repoId, 'integrate', lane.title, cb, plan, undefined, true);
      setState((s) => ({ ...s, conductTurnId: id }));
    },
    [patchWorker],
  );

  /**
   * Take a worker off the board — the undo behind a misrouted message, and the long-press
   * "Delete Worker" on its card. Stops whatever it has in flight first, so a worker deleted
   * mid-run doesn't keep coding on the Mac after it's gone from the board. Both ids matter: a
   * steered worker is stopped by its chat turn, a spawned one only by the conduct turn that runs
   * it. Its branch/worktree are left for the daemon to reclaim.
   */
  const removeWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (lane?.turnId) client?.stop(lane.turnId);
    if (lane?.conductId) client?.stop(lane.conductId);
    client?.unsubscribeWorker(workerId);
    setState((s) => {
      if (!s.workers[workerId]) return s;
      const workers = { ...s.workers };
      delete workers[workerId];
      return { ...s, workers };
    });
  }, []);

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

  const reset = React.useCallback(() => setState(INITIAL), []);

  return {
    state,
    spawn,
    sendToWorker,
    deliver,
    removeWorker,
    stopWorker,
    stopFleet,
    reset,
  };
}
