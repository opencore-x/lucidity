import { sessionProvider } from '@lucidity/shared';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore, restoreRejectedDraft } from '@/stores/computerDraftStore';
import { Alert } from 'react-native';
import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';
import { clampTitle } from '@/hooks/fleetLead';
import { healLanes, queuedWorkerMessages, type QueuedWorkerTurn } from '@/lib/fleetHeal';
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
  const computerPresence = useComputerStore((s) => s.presence);
  const roomStatus = useComputerStore((s) => s.status);
  const [state, setState] = React.useState<FleetState>(INITIAL);
  // Pending follow-ups stay outside the live transcript until dispatch. Otherwise
  // the previous worker's deltas would append to the queued assistant bubble.
  const [queued, setQueuedState] = React.useState<Record<string, QueuedWorkerTurn[]>>({});
  const queuedRef = React.useRef(queued);
  const setQueued = React.useCallback(
    (update: React.SetStateAction<Record<string, QueuedWorkerTurn[]>>) => {
      const next = typeof update === 'function' ? update(queuedRef.current) : update;
      queuedRef.current = next;
      setQueuedState(next);
    },
    []
  );
  const steeringRef = React.useRef(new Map<string, string>());
  const activeFollowups = React.useRef(new Set<string>());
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
    const workers = Object.fromEntries(
      Object.entries(state.workers).map(([id, lane]) => [
        id,
        {
          ...lane,
          messages: [...lane.messages, ...queuedWorkerMessages(queued[id])],
        },
      ])
    );
    const t = setTimeout(() => void saveFleet({ workers }), 600);
    return () => clearTimeout(t);
  }, [state.workers, queued]);

  const patchWorker = React.useCallback((id: string, patch: Partial<WorkerLane>) => {
    setState((s) =>
      s.workers[id] ? { ...s, workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } } } : s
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
      next[li] = { ...next[li]!, text, state: 'streaming', note: undefined };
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
      onSession: (sessionId) => patchWorker(id, { resume: sessionId }),
      onApproval: (approval) =>
        patchLastLucid(id, (m) => ({
          ...m,
          state: 'streaming',
          note: undefined,
          approvals: [...(m.approvals ?? []).filter((a) => a.id !== approval.id), approval],
        })),
      onApprovalResolved: (approvalId) =>
        patchLastLucid(id, (m) => ({
          ...m,
          approvals: m.approvals?.filter((a) => a.id !== approvalId),
        })),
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
      onCancelled: () =>
        patchLastLucid(id, (m) => ({ ...m, state: 'cancelled', approvals: undefined })),
      onError: () => {},
    }),
    [appendDelta, patchLastLucid, patchWorker]
  );

  // Incremental: add ONE more worker to the running fleet WITHOUT resetting the others — fires a
  // one-worker auto run that delivers its own PR. This is "keep telling Lucid what you want": each
  // call spins up another agent in parallel. Because per-feature delivery makes workers fully
  // independent, a spawn is just a run with a single-worker plan; the lanes accumulate here.
  const spawn = React.useCallback(
    (repoId: string, brief: string, title?: string): string | null => {
      const draftAccount = useComputerDraftStore.getState().account;
      const client = getSharedRoomClient();
      if (!client) {
        setState((s) => ({ ...s, phase: 'error', error: 'Not connected to Lucid.' }));
        return null;
      }
      const available = client.availability('conduct');
      if (!available.canSend) {
        restoreRejectedDraft(`code:${repoId}`, { text: brief });
        Alert.alert(available.title, available.detail);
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
          if (activeFollowups.current.has(workerId)) return;
          restoreRejectedDraft(`code:${repoId}`, { text: brief }, draftAccount);
          patchWorker(workerId, { status: 'failed', detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
        onFleetPlan: (p) => {
          for (const pw of p.workers)
            client.subscribeWorker(pw.workerId, autoWorkerCb(pw.workerId));
        },
        onWorkerStatus: (wid, status, meta) => {
          patchWorker(wid, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          });
          // The spawned worker's turn settles via status (it has no onDone) — close its streaming
          // lucid bubble when it leaves 'working'.
          if (status !== 'working' && !activeFollowups.current.has(wid)) {
            patchLastLucid(wid, (msg) =>
              msg.state === 'cancelled'
                ? msg
                : { ...msg, state: status === 'failed' ? 'error' : 'done' }
            );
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
    [autoWorkerCb, patchWorker, patchLastLucid]
  );

  // Steer a worker by drilling into its chat and talking to it. Continues its Claude session
  // (resume) so it's a real conversation, in its own fleet/<repo>/<workerId> worktree; its frames
  // come back on the code turn's own id.
  const startWorkerTurn = React.useCallback(
    (repoId: string, workerId: string, prompt: string) => {
      const draftAccount = useComputerDraftStore.getState().account;
      const client = getSharedRoomClient();
      if (!client) return;
      const resume = stateRef.current.workers[workerId]?.resume;
      patchWorker(workerId, { status: 'working', sending: true, detail: undefined });
      pushTurn(workerId, prompt); // a real user bubble + a fresh streaming lucid bubble
      const cb: AskCallbacks = {
        onSession: (sessionId) => patchWorker(workerId, { resume: sessionId }),
        onApproval: (approval) =>
          patchLastLucid(workerId, (m) => ({
            ...m,
            state: 'streaming',
            note: undefined,
            approvals: [...(m.approvals ?? []).filter((a) => a.id !== approval.id), approval],
          })),
        onApprovalResolved: (approvalId) =>
          patchLastLucid(workerId, (m) => ({
            ...m,
            approvals: m.approvals?.filter((a) => a.id !== approvalId),
          })),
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
          activeFollowups.current.delete(workerId);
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
          activeFollowups.current.delete(workerId);
          patchWorker(workerId, { sending: false, status: 'review', turnId: undefined });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'cancelled' }));
        },
        onInterrupted: (message) => {
          patchLastLucid(workerId, (m) => ({ ...m, state: 'interrupted', note: message }));
        },
        onGaveUp: () => {
          activeFollowups.current.delete(workerId);
          patchWorker(workerId, { status: 'failed', sending: false, turnId: undefined });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'incomplete' }));
        },
        onError: (m) => {
          restoreRejectedDraft(`worker:${workerId}`, { text: prompt }, draftAccount);
          activeFollowups.current.delete(workerId);
          patchWorker(workerId, { status: 'failed', sending: false, turnId: undefined, detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
      };
      const turnId = client.code(
        repoId,
        prompt,
        cb,
        resume,
        undefined,
        undefined,
        undefined,
        workerId
      );
      patchWorker(workerId, { turnId });
    },
    [appendDelta, patchWorker, pushTurn, patchLastLucid]
  );

  const sendToWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string, resendId?: string) => {
      if (!prompt.trim()) return;
      const available = getSharedRoomClient()?.availability(
        'code',
        sessionProvider(stateRef.current.workers[workerId]?.resume)
      );
      if (!available?.canSend) {
        restoreRejectedDraft(`worker:${workerId}`, { text: prompt });
        Alert.alert(
          available?.title ?? 'Cannot reach Lucidity',
          available?.detail ?? 'Your draft is saved.'
        );
        return;
      }
      if (resendId)
        setState((previous) => {
          const lane = previous.workers[workerId];
          return lane
            ? {
                ...previous,
                workers: {
                  ...previous.workers,
                  [workerId]: {
                    ...lane,
                    messages: lane.messages.map((message) =>
                      message.id === resendId ? { ...message, resent: true } : message
                    ),
                  },
                },
              }
            : previous;
        });
      const turn = { id: uuidv7(), repoId, prompt };
      setQueued((previous) => ({ ...previous, [workerId]: [...(previous[workerId] ?? []), turn] }));
    },
    [setQueued]
  );

  const dropQueued = React.useCallback((workerId: string, id: string) => {
    if (steeringRef.current.get(workerId) === id) return;
    setQueued((previous) => ({
      ...previous,
      [workerId]: previous[workerId]?.filter((turn) => turn.id !== id) ?? [],
    }));
  }, [setQueued]);

  React.useEffect(() => {
    if (!getSharedRoomClient()) return;
    for (const [workerId, turns] of Object.entries(queued)) {
      const lane = state.workers[workerId];
      const next = turns[0];
      if (!getSharedRoomClient()?.availability('code', sessionProvider(lane?.resume)).canSend)
        continue;
      if (
        !next ||
        !lane ||
        lane.sending ||
        lane.status === 'working' ||
        steeringRef.current.has(workerId) ||
        activeFollowups.current.has(workerId)
      )
        continue;
      const lastReply = lane.messages.findLast((message) => message.role === 'lucid');
      if (
        lastReply &&
        !lastReply.resent &&
        ['interrupted', 'incomplete', 'error'].includes(lastReply.state ?? '')
      )
        continue;
      // Reserve synchronously before React applies state, and read resume only now.
      activeFollowups.current.add(workerId);
      setQueued((previous) => ({
        ...previous,
        [workerId]: previous[workerId]?.filter((turn) => turn.id !== next.id) ?? [],
      }));
      startWorkerTurn(next.repoId, workerId, next.prompt);
    }
  }, [queued, state.workers, startWorkerTurn, computerPresence, roomStatus, setQueued]);

  /**
   * Take a worker off the board — the undo behind a misrouted message, and the long-press
   * "Delete Worker" on its card. Stops whatever it has in flight first, so a worker deleted
   * mid-run doesn't keep coding on the Mac after it's gone from the board. Both ids matter: a
   * steered worker is stopped by its chat turn, a spawned one only by the conduct turn that runs
   * it. Its branch/worktree are left for the daemon to reclaim.
   */
  const removeWorker = React.useCallback((workerId: string) => {
    activeFollowups.current.delete(workerId);
    setQueued((previous) => {
      const next = { ...previous };
      delete next[workerId];
      return next;
    });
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
  }, [setQueued]);

  /** Stop a worker's in-flight chat turn (design-first). Its onCancelled settles the lane. */
  const stopWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (!client || !lane) return;
    client.stop(lane.turnId ?? workerId);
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

  const steerQueued = React.useCallback(async (workerId: string, id: string) => {
    if (steeringRef.current.has(workerId)) return;
    const turn = queuedRef.current[workerId]?.find((entry) => entry.id === id);
    if (!turn) throw new Error('This message is no longer queued.');
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (!client || !lane || (!lane.sending && lane.status !== 'working'))
      throw new Error('This worker has no running turn.');
    steeringRef.current.set(workerId, id);
    try {
      await client.steer(lane.turnId ?? workerId, turn.prompt);
      setQueued((previous) => ({
        ...previous,
        [workerId]: previous[workerId]?.filter((entry) => entry.id !== id) ?? [],
      }));
      setState((s) => {
        const current = s.workers[workerId];
        return current
          ? {
              ...s,
              workers: {
                ...s.workers,
                [workerId]: {
                  ...current,
                  messages: [
                    ...current.messages,
                    { id: `queued-user-${id}`, role: 'user', text: turn.prompt },
                  ],
                },
              },
            }
          : s;
      });
    } finally {
      steeringRef.current.delete(workerId);
      // Wake dispatch if the running turn finished while the correction was pending.
      // On rejection the original message is still queued, in its original position.
      setQueued((previous) => ({ ...previous }));
    }
  }, [setQueued]);

  const reset = React.useCallback(() => {
    activeFollowups.current.clear();
    setQueued({});
    setState(INITIAL);
  }, [setQueued]);

  return {
    state,
    queued,
    dropQueued,
    spawn,
    sendToWorker,
    steerQueued,
    removeWorker,
    stopWorker,
    stopFleet,
    reset,
  };
}
